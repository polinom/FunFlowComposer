"""Warm SoulX-Singer worker: reads one JSON request per stdin line, writes one JSON reply per stdout line."""
import argparse, hashlib, json, os, re, sys, time, traceback
from collections import OrderedDict
from pathlib import Path

ModelSha256 = '447eaf41f91a6b6659d55e9ec3c9b809221724fb8592aebaec35a23751a5b500'
SampleRate = 24000
MaxSegmentSeconds = 15.0
MinGapSeconds = 0.2
EdgeRestSeconds = 0.25
Voices = ('en_prompt', 'en_target', 'zh_prompt', 'zh_target', 'yue_target')
MaxCustomPrompts = 16
MinReferenceSeconds = 3.0
MaxReferenceSeconds = 15.5
KeyPattern = re.compile(r'^[a-f0-9]{64}$')
WordPattern = re.compile(r"^[A-Za-z]+(?:'[A-Za-z]+)*$")


class ScoreError(ValueError):
    pass


def reply(message):
    sys.__stdout__.write(json.dumps(message) + '\n')
    sys.__stdout__.flush()


def log(*parts):
    print(*parts, file=sys.stderr, flush=True)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as file:
        for chunk in iter(lambda: file.read(1 << 24), b''):
            digest.update(chunk)
    return digest.hexdigest()


class Pronouncer:
    def __init__(self, phones):
        from g2p_en import G2p
        self.g2p = G2p()
        self.phones = phones
        self.cache = {}

    def word(self, text):
        cleaned = text.strip().strip('.,!?;:"()').replace('’', "'")
        if not WordPattern.match(cleaned):
            raise ScoreError(f'Lyric "{text}" is not a single English word; split it into one word per note')
        key = cleaned.lower()
        if key not in self.cache:
            symbols = [symbol for symbol in self.g2p(key) if re.match(r'^[A-Z]+[0-2]?$', symbol)]
            if len(symbols) == 0:
                raise ScoreError(f'No pronunciation found for "{text}"; pass phonemes for that note')
            self.cache[key] = 'en_' + '-'.join(symbols)
        return self.check(self.cache[key], text)

    def check(self, phoneme, text):
        if not phoneme.startswith('en_'):
            raise ScoreError(f'Phonemes for "{text}" must look like en_K-AE1-N')
        unknown = [symbol for symbol in phoneme[3:].split('-') if 'en_' + symbol not in self.phones]
        if len(unknown) > 0:
            raise ScoreError(f'Unknown phonemes {unknown} for "{text}" (use ARPAbet with stress digits)')
        return phoneme


def events_of(request, pronouncer):
    bpm = float(request['bpm'])
    seconds = 60.0 / bpm
    events, cursor, previous = [], 0.0, None
    for entry in request['notes']:
        start, length, pitch, lyric = float(entry[0]) * seconds, float(entry[1]) * seconds, int(entry[2]), str(entry[3])
        phonemes = entry[4] if len(entry) > 4 and entry[4] else None
        if start < cursor - 1e-6:
            raise ScoreError(f'Notes overlap at beat {entry[0]}; a vocal part is one voice, use another call for harmonies')
        if start > cursor + 1e-6:
            events.append(dict(start=cursor, duration=start - cursor, pitch=0, text='<SP>', phoneme='<SP>', type=1))
            previous = None if start - cursor >= MinGapSeconds else previous
        if lyric in ('-', '+', '_'):
            if previous is None:
                raise ScoreError(f'The continuation at beat {entry[0]} has no word right before it')
            text, phoneme, kind = previous['text'], previous['phoneme'], 3
        else:
            text = lyric.strip().strip('.,!?;:"()')
            phoneme = pronouncer.check(str(phonemes), lyric) if phonemes else pronouncer.word(lyric)
            kind = 2
        event = dict(start=start, duration=length, pitch=pitch, text=text, phoneme=phoneme, type=kind)
        events.append(event)
        previous, cursor = event, start + length
    return events


def segments_of(events):
    sung = [index for index, event in enumerate(events) if event['type'] != 1]
    phrases, current = [], []
    for index in sung:
        if len(current) > 0 and events[index]['start'] - (events[current[-1]]['start'] + events[current[-1]]['duration']) >= MinGapSeconds:
            phrases.append(current)
            current = []
        current.append(index)
    if len(current) > 0:
        phrases.append(current)
    segments = []
    for phrase in phrases:
        first, last = events[phrase[0]], events[phrase[-1]]
        if last['start'] + last['duration'] - first['start'] > MaxSegmentSeconds:
            raise ScoreError(f'The phrase starting at {first["start"]:.2f} s runs over {MaxSegmentSeconds:.0f} s without a rest; add a rest of at least a beat')
        if len(segments) > 0 and last['start'] + last['duration'] - events[segments[-1][0]]['start'] <= MaxSegmentSeconds - 2 * EdgeRestSeconds:
            segments[-1] = list(range(segments[-1][0], phrase[-1] + 1))
        else:
            segments.append(list(range(phrase[0], phrase[-1] + 1)))
    return segments


def segment_meta(events, indices, label):
    notes = [events[index] for index in indices]
    previous_end = 0.0
    first_index = indices[0]
    if first_index > 0:
        previous_end = events[first_index - 1]['start']
    lead = min(EdgeRestSeconds, notes[0]['start'] - previous_end) if first_index > 0 else min(EdgeRestSeconds, notes[0]['start'])
    begin = notes[0]['start'] - max(0.0, lead)
    end = notes[-1]['start'] + notes[-1]['duration'] + EdgeRestSeconds
    rest = lambda duration: dict(duration=duration, pitch=0, text='<SP>', phoneme='<SP>', type=1)
    items = ([rest(round(notes[0]['start'] - begin, 6))] if notes[0]['start'] - begin > 1e-4 else []) + notes + [rest(EdgeRestSeconds)]
    meta = dict(index=label, language='English', time=[round(begin * 1000), round(end * 1000)],
        duration=' '.join(str(round(item['duration'], 6)) for item in items), text=' '.join(item['text'] for item in items),
        phoneme=' '.join(item['phoneme'] for item in items), note_pitch=' '.join(str(item['pitch']) for item in items),
        note_type=' '.join(str(item['type']) for item in items))
    return begin, end, meta


def reference_meta(reference, pronouncer, clip_seconds):
    """SoulX-Singer metadata for a user's reference clip: its notes in seconds, with rests filling the clip from 0 to its end."""
    try:
        events = events_of(dict(bpm=60, notes=reference['notes']), pronouncer)
    except ScoreError as error:
        raise ScoreError(f'Voice reference: {error}') from None
    end = events[-1]['start'] + events[-1]['duration'] if len(events) > 0 else 0.0
    if not any(event['type'] != 1 for event in events):
        raise ScoreError('Voice reference: the transcript has no sung notes')
    if end > clip_seconds + 0.05:
        raise ScoreError(f'Voice reference: the notes run to {end:.2f} s but the clip is {clip_seconds:.2f} s long')
    items = events + ([dict(start=end, duration=clip_seconds - end, pitch=0, text='<SP>', phoneme='<SP>', type=1)] if clip_seconds - end > 1e-3 else [])
    return dict(index='reference', language='English', time=[0, round(clip_seconds * 1000)],
        duration=' '.join(str(round(item['duration'], 6)) for item in items), text=' '.join(item['text'] for item in items),
        phoneme=' '.join(item['phoneme'] for item in items), note_pitch=' '.join(str(item['pitch']) for item in items),
        note_type=' '.join(str(item['type']) for item in items))


def trim_reference(source, clip, from_seconds, to_seconds):
    """Writes the [from, to) range of the source as 24 kHz mono 16-bit to clip."""
    import numpy, soundfile, torch, torchaudio
    audio, rate = soundfile.read(source, dtype='float32', always_2d=True)
    audio = audio[int(round(from_seconds * rate)):int(round(to_seconds * rate))].mean(axis=1)
    if len(audio) < MinReferenceSeconds * rate:
        raise ScoreError(f'Voice reference: the clip is shorter than {MinReferenceSeconds:.0f} s')
    if rate != SampleRate:
        audio = torchaudio.functional.resample(torch.from_numpy(audio), rate, SampleRate).numpy()
    peak = float(numpy.max(numpy.abs(audio)))
    if peak < 1e-3:
        raise ScoreError('Voice reference: the clip is silent')
    audio = audio * min(1.0, 0.95 / peak) if peak > 0.95 else audio
    partial = clip + '.part'
    soundfile.write(partial, audio, SampleRate, subtype='PCM_16', format='WAV')
    os.replace(partial, clip)


class Singer:
    def __init__(self, runtime, device, hybrid, steps):
        import torch
        vendor = runtime / 'vendor/SoulX-Singer'
        sys.path.insert(0, str(vendor))
        os.chdir(vendor)
        from soulxsinger.models.soulxsinger import SoulXSinger
        from soulxsinger.utils.file_utils import load_config
        from soulxsinger.utils.data_processor import DataProcessor
        self.torch, self.vendor, self.device, self.steps = torch, vendor, device, steps
        started = time.perf_counter()
        checkpoint_path = runtime / 'models/model.pt'
        if sha256(checkpoint_path) != ModelSha256:
            raise RuntimeError(f'{checkpoint_path} does not match the pinned SoulX-Singer checkpoint')
        self.config = load_config(str(vendor / 'soulxsinger/config/soulxsinger.yaml'))
        model = SoulXSinger(self.config)
        checkpoint = torch.load(checkpoint_path, map_location='cpu', weights_only=False)
        model.load_state_dict(checkpoint['state_dict'], strict=True)
        del checkpoint
        model.eval().to(device)
        if hybrid and device == 'mps':
            class CpuAudio(torch.nn.Module):
                def __init__(self, module):
                    super().__init__()
                    self.module = module.cpu()

                def forward(self, x):
                    return self.module(x.cpu()).to(x.device)
            model.mel = CpuAudio(model.mel)
            model.vocoder = CpuAudio(model.vocoder)
        self.model = model
        self.processor = DataProcessor(hop_size=self.config.audio.hop_size, sample_rate=self.config.audio.sample_rate, device=device)
        self.pronouncer = Pronouncer(self.processor.phone2idx)
        self.prompts = {}
        self.custom = OrderedDict()
        self.load_seconds = time.perf_counter() - started

    def prompt(self, voice, scratch):
        if voice not in self.prompts:
            import soundfile
            meta = json.loads((self.vendor / f'example/audio/{voice}.json').read_text())[0]
            audio, rate = soundfile.read(self.vendor / f'example/audio/{voice}.mp3', dtype='float32')
            wav = scratch / f'prompt-{voice}.wav'
            soundfile.write(wav, audio, rate)
            self.prompts[voice] = self.processor.process(meta, str(wav))
        return self.prompts[voice]

    def custom_prompt(self, reference):
        import soundfile
        key = str(reference.get('key', ''))
        if not KeyPattern.match(key):
            raise ScoreError('Voice reference: invalid key')
        if key in self.custom:
            self.custom.move_to_end(key)
            return self.custom[key]
        clip = reference['clip']
        if reference.get('source'):
            from_seconds, to_seconds = float(reference['fromSeconds']), float(reference['toSeconds'])
            if not 0 <= from_seconds < to_seconds or to_seconds - from_seconds > MaxReferenceSeconds:
                raise ScoreError(f'Voice reference: the clip must be {MinReferenceSeconds:.0f} to {MaxReferenceSeconds:.0f} seconds')
            trim_reference(reference['source'], clip, from_seconds, to_seconds)
        clip_seconds = soundfile.info(clip).duration
        meta = reference_meta(reference, self.pronouncer, clip_seconds)
        self.custom[key] = self.processor.process(meta, clip)
        while len(self.custom) > MaxCustomPrompts:
            self.custom.popitem(last=False)
        return self.custom[key]

    def sing(self, request, output, scratch):
        import numpy, soundfile
        torch = self.torch
        voice = request.get('voice', 'en_prompt')
        reference = request.get('reference')
        if reference is None and voice not in Voices:
            raise ScoreError(f'Unknown voice {voice}')
        events = events_of(request, self.pronouncer)
        if not any(event['type'] != 1 for event in events):
            raise ScoreError('The score has no sung notes')
        segments = segments_of(events)
        prompt = self.custom_prompt(reference) if reference is not None else self.prompt(voice, scratch)
        total = events[-1]['start'] + events[-1]['duration']
        length = int(round((total + EdgeRestSeconds) * SampleRate))
        merged = numpy.zeros(length, dtype=numpy.float32)
        torch.manual_seed(int(request.get('seed', 42)))
        started = time.perf_counter()
        for number, indices in enumerate(segments):
            begin, end, meta = segment_meta(events, indices, f'segment-{number}')
            target = self.processor.process(meta)
            with torch.inference_mode():
                wav = self.model.infer({'prompt': prompt, 'target': target}, auto_shift=False, pitch_shift=0, n_steps=self.steps, cfg=3, control='score', use_fp16=False)
            if self.device == 'mps':
                torch.mps.synchronize()
            samples = wav.squeeze().cpu().numpy().astype(numpy.float32)
            offset = int(round(begin * SampleRate))
            count = min(len(samples), length - offset)
            merged[offset:offset + count] += samples[:count]
        inference_seconds = time.perf_counter() - started
        if not numpy.isfinite(merged).all():
            raise RuntimeError('The model produced non-finite audio')
        raw_peak = float(numpy.max(numpy.abs(merged)))
        rms = float(numpy.sqrt(numpy.mean(merged ** 2)))
        if raw_peak < 1e-3 or rms < 1e-4:
            raise RuntimeError('The model produced silence')
        gain = 10 ** (float(request.get('gainDb', -3)) / 20)
        if raw_peak * gain > 0.89:
            gain = 0.89 / raw_peak
        merged *= gain
        soundfile.write(output, merged, SampleRate, subtype='PCM_16')
        return dict(duration=length / SampleRate, sampleRate=SampleRate, channels=1, segments=len(segments), rawPeak=raw_peak,
            peak=float(numpy.max(numpy.abs(merged))), gainDb=float(20 * numpy.log10(gain)), inferenceSeconds=round(inference_seconds, 2),
            words=[event['text'] for event in events if event['type'] == 2], phonemes=sorted({event['phoneme'] for event in events if event['type'] == 2}))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime', default=os.path.expanduser('~/.funflow/singing'))
    parser.add_argument('--device', default='mps', choices=['mps', 'cpu', 'cuda'])
    parser.add_argument('--steps', type=int, default=32)
    parser.add_argument('--no-hybrid', action='store_true')
    parser.add_argument('--check', help='Parse a request JSON file without loading the model')
    args = parser.parse_args()
    sys.stdout = sys.stderr
    if args.check:
        phones = json.loads((Path(args.runtime) / 'vendor/SoulX-Singer/soulxsinger/utils/phoneme/phone_set.json').read_text())
        request = json.loads(Path(args.check).read_text())
        events = events_of(request, Pronouncer(set(phones)))
        log(json.dumps([segment_meta(events, indices, f'segment-{number}') for number, indices in enumerate(segments_of(events))], indent=2))
        return
    singer = Singer(Path(args.runtime).resolve(), args.device, not args.no_hybrid, args.steps)
    reply(dict(event='ready', loadSeconds=round(singer.load_seconds, 2)))
    for line in sys.stdin:
        if not line.strip():
            continue
        request = json.loads(line)
        identifier = request.get('id')
        try:
            scratch = Path(request['output']).parent
            result = singer.sing(request, request['output'], scratch)
            reply(dict(event='done', id=identifier, **result))
        except ScoreError as error:
            reply(dict(event='failed', id=identifier, error=str(error), invalid=True))
        except Exception as error:
            log(traceback.format_exc())
            reply(dict(event='failed', id=identifier, error=str(error)[:500]))


if __name__ == '__main__':
    main()
