"""Warm YuE2 score worker: style and lyrics in, a chord-annotated ABC score out (the symbolic planning stage only).

Reads one JSON request per stdin line and writes one JSON reply per stdout line. Only the YuE2-3B checkpoint is
loaded; the semantic, acoustic and VAE stages that turn a score into audio are never run.
"""
import argparse, json, sys, time, traceback
from pathlib import Path

MaxLyrics = 4000
MaxStyle = 400


class RequestError(ValueError):
    pass


def reply(message):
    sys.__stdout__.write(json.dumps(message) + '\n')
    sys.__stdout__.flush()


def log(*parts):
    print(*parts, file=sys.stderr, flush=True)


def check(request):
    style, lyrics = request.get('style'), request.get('lyrics')
    if not isinstance(style, str) or not style.strip() or len(style) > MaxStyle:
        raise RequestError(f'style must be 1 to {MaxStyle} characters')
    if not isinstance(lyrics, str) or not lyrics.strip() or len(lyrics) > MaxLyrics:
        raise RequestError(f'lyrics must be 1 to {MaxLyrics} characters')
    cot = request.get('cot', 'full')
    if cot not in ('full', 'melody'):
        raise RequestError('cot must be full or melody')
    seed = request.get('seed', 831001)
    if type(seed) is not int or not 0 <= seed < 2 ** 31:
        raise RequestError('seed must be a whole number from 0 to 2147483647')
    return style.strip(), lyrics.strip(), cot, seed


class Planner:
    def __init__(self, model_dir):
        import torch
        from yue2.modeling_yue2 import YuE2ForCausalLM
        from yue2.tokenization_yue2 import YuE2TextTokenizer
        from yue2.protocol import GenerationConfig
        self.torch = torch
        self.device = torch.device('cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu')
        self.tokenizer = YuE2TextTokenizer(model_dir / 'qwen.tiktoken')
        self.sampling = GenerationConfig().abc
        self.model = YuE2ForCausalLM.from_pretrained(model_dir, local_files_only=True, dtype=torch.bfloat16,
                                                     low_cpu_mem_usage=True).eval().to(self.device)

    def plan(self, style, lyrics, cot, seed):
        from yue2.protocol import SongRequest, token_prefixes
        from yue2.sampling import generate_tokens
        request = SongRequest(style=style, lyrics=lyrics, cot=cot, seed=seed)
        prefix = token_prefixes(request, self.tokenizer)
        with self.torch.inference_mode():
            ids, timing, truncated = generate_tokens(self.model, prefix, self.sampling, seed, 'abc', use_cuda_graph=False)
        if self.device.type == 'mps':
            self.torch.mps.empty_cache()
        return self.tokenizer.decode(list(ids)), len(ids), bool(truncated), timing


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime', required=True)
    args = parser.parse_args()
    sys.stdout = sys.stderr  # library prints must not corrupt the reply stream
    started = time.time()
    planner = Planner(Path(args.runtime) / 'models' / 'YuE2-3B')
    log(f'YuE2 planner on {planner.device}')
    reply({'event': 'ready', 'loadSeconds': round(time.time() - started, 1)})
    for line in sys.__stdin__:
        if not line.strip():
            continue
        request = {}
        try:
            request = json.loads(line)
            style, lyrics, cot, seed = check(request)
            begin = time.time()
            abc, tokens, truncated, timing = planner.plan(style, lyrics, cot, seed)
            if 'V:' not in abc and 'K:' not in abc:
                raise RuntimeError('The model did not write a score')
            reply({'event': 'done', 'id': request.get('id'), 'abc': abc, 'tokens': tokens, 'truncated': truncated,
                   'inferenceSeconds': round(time.time() - begin, 1), 'tokensPerSecond': round(timing.get('output_tps', 0), 1)})
        except RequestError as error:
            reply({'event': 'failed', 'id': request.get('id'), 'error': str(error), 'invalid': True})
        except Exception as error:
            traceback.print_exc()
            reply({'event': 'failed', 'id': request.get('id'), 'error': f'{type(error).__name__}: {error}'[:1000]})


if __name__ == '__main__':
    main()
