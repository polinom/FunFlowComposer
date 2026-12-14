// Reads the chord-annotated ABC score that YuE2 writes (and the small ABC subset around it) into beat-based parts,
// chords, sections and tempo an agent can place. Beats are quarter notes; pitches are MIDI (C = 60, c = 72).

export type ScoreNote = [number, number, number]
export type ScoreChord = [number, number, string, number[]]
export type ScoreSection = { name: string, startBeats: number, lengthBeats: number, startBar: number, bars: number }
export type ScorePart = { name: string, notes: ScoreNote[], lowestPitch?: number, highestPitch?: number }
export type ParsedScore = {
    bpm: number, meter: string, key: string, beatsPerBar: number, bars: number, lengthBeats: number,
    sections: ScoreSection[], chords: ScoreChord[], parts: ScorePart[]
}

const LetterSemitones: Record<string, number> = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11}
const SharpOrder = ["F", "C", "G", "D", "A", "E", "B"]
const NaturalFifths: Record<string, number> = {F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5}
const ModeOffsets: Record<string, number> = {"": 0, maj: 0, ion: 0, m: -3, min: -3, aeo: -3, mix: -1, dor: -2, phr: -4, lyd: 1, loc: -5}

const round = (value: number): number => Math.round(value * 1000) / 1000

const fraction = (text: string): number | undefined => {
    const match = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(text)
    if (match !== null) {return Number(match[1]) / Number(match[2])}
    const number = Number(text.trim())
    return Number.isFinite(number) && number > 0 ? number : undefined
}

// The key signature as an accidental (in semitones) per note letter.
export const keySignature = (key: string): Record<string, number> => {
    const match = /^\s*([A-Ga-g])([#b]?)\s*([A-Za-z]*)/.exec(key)
    const result: Record<string, number> = {}
    if (match === null) {return result}
    const mode = match[3].toLowerCase()
    const offset = ModeOffsets[mode === "m" ? "m" : mode.slice(0, 3)] ?? 0
    // Sharps (positive) or flats (negative): the tonic's place on the circle of fifths, shifted by the mode.
    const fifths = NaturalFifths[match[1].toUpperCase()] + (match[2] === "#" ? 7 : match[2] === "b" ? -7 : 0) + offset
    if (fifths > 0) {SharpOrder.slice(0, Math.min(7, fifths)).forEach(letter => result[letter] = 1)}
    if (fifths < 0) {[...SharpOrder].reverse().slice(0, Math.min(7, -fifths)).forEach(letter => result[letter] = -1)}
    return result
}

const ChordIntervals: ReadonlyArray<[RegExp, number[]]> = [
    [/^(maj7|M7|Δ7?)/, [0, 4, 7, 11]], [/^(maj9|M9)/, [0, 4, 7, 11, 14]], [/^(m7b5|ø7?)/, [0, 3, 6, 10]], [/^(dim7|°7)/, [0, 3, 6, 9]],
    [/^(dim|°)/, [0, 3, 6]], [/^(aug|\+)/, [0, 4, 8]], [/^(m\(?maj7\)?|mM7)/, [0, 3, 7, 11]], [/^(m9|min9)/, [0, 3, 7, 10, 14]],
    [/^(m7|min7|-7)/, [0, 3, 7, 10]], [/^(m6|min6)/, [0, 3, 7, 9]], [/^(madd9)/, [0, 3, 7, 14]], [/^(m|min|-)/, [0, 3, 7]],
    [/^(sus2)/, [0, 2, 7]], [/^(7sus4|7sus)/, [0, 5, 7, 10]], [/^(sus4|sus)/, [0, 5, 7]], [/^(add9|add2)/, [0, 4, 7, 14]],
    [/^(13)/, [0, 4, 7, 10, 14, 21]], [/^(11)/, [0, 4, 7, 10, 14, 17]], [/^(9)/, [0, 4, 7, 10, 14]], [/^(7)/, [0, 4, 7, 10]],
    [/^(69|6\/9)/, [0, 4, 7, 9, 14]], [/^(6)/, [0, 4, 7, 9]], [/^(5)/, [0, 7]]
]

const pitchClass = (text: string): number | undefined => {
    const match = /^([A-G])([#b♯♭]?)/.exec(text)
    if (match === null) {return undefined}
    return (LetterSemitones[match[1]] + (match[2] === "#" || match[2] === "♯" ? 1 : match[2] === "b" || match[2] === "♭" ? -1 : 0) + 12) % 12
}

// A close voicing of a chord symbol around C3 (MIDI 48 to 59 for the root), with a slash bass an octave below the root.
export const chordPitches = (symbol: string): number[] => {
    const match = /^([A-G][#b♯♭]?)([^/]*)(?:\/([A-G][#b♯♭]?))?$/.exec(symbol.trim())
    if (match === null) {return []}
    const root = pitchClass(match[1])
    if (root === undefined) {return []}
    const quality = match[2].trim()
    const intervals = quality.length === 0 ? [0, 4, 7] : ChordIntervals.find(([pattern]) => pattern.test(quality))?.[1] ?? [0, 4, 7]
    const rootPitch = 48 + root
    const pitches = intervals.map(interval => rootPitch + interval)
    const bass = match[3] === undefined ? undefined : pitchClass(match[3])
    if (bass !== undefined && bass !== root) {
        let bassPitch = 36 + bass
        if (bassPitch >= rootPitch) {bassPitch -= 12}
        return [bassPitch, ...pitches]
    }
    return pitches
}

type Voice = { name: string, position: number, notes: ScoreNote[], tie: boolean, lastNotes: number[] }

export const parseAbc = (abc: string): ParsedScore => {
    let meter = "4/4", beatsPerBar = 4, unit = 1 / 8, unitSet = false, bpm = 120, key = "C"
    let signature = keySignature(key)
    const voices = new Map<string, Voice>()
    const chords: Array<{ start: number, symbol: string }> = []
    const sectionMarks: Array<{ name: string, start: number }> = []
    let current: Voice | undefined
    const voiceFor = (name: string): Voice => {
        const existing = voices.get(name)
        if (existing !== undefined) {return existing}
        const created: Voice = {name, position: 0, notes: [], tie: false, lastNotes: []}
        voices.set(name, created)
        return created
    }
    const furthest = () => Math.max(0, ...[...voices.values()].map(voice => voice.position))
    const field = (name: string, value: string, inline: boolean) => {
        switch (name) {
            case "M": {
                const text = value.trim()
                meter = text === "C" ? "4/4" : text === "C|" ? "2/2" : text
                const parsed = /^(\d+)\/(\d+)$/.exec(meter)
                if (parsed !== null) {
                    beatsPerBar = Number(parsed[1]) * 4 / Number(parsed[2])
                    if (!unitSet) {unit = Number(parsed[1]) / Number(parsed[2]) < 0.75 ? 1 / 16 : 1 / 8}
                }
                break
            }
            case "L": {
                const parsed = fraction(value)
                if (parsed !== undefined) {
                    unit = parsed
                    unitSet = true
                }
                break
            }
            case "Q": {
                const match = /(?:(\d+\/\d+)\s*=\s*)?(\d+(?:\.\d+)?)\s*$/.exec(value.replace(/"[^"]*"/g, "").trim())
                if (match !== null) {
                    const beatUnit = match[1] === undefined ? 1 / 4 : fraction(match[1]) ?? 1 / 4
                    const value = Number(match[2])
                    if (value > 0) {bpm = round(value * beatUnit * 4)}
                }
                break
            }
            case "K": {
                key = value.trim().split(/\s+/)[0] || key
                signature = keySignature(key)
                break
            }
            case "V": {
                const name = value.trim().split(/\s+/)[0]
                if (name.length > 0) {
                    const voice = voiceFor(name)
                    if (!inline || current === undefined || current !== voice) {current = voice}
                }
                break
            }
        }
    }
    const body = (line: string) => {
        const voice = current ?? voiceFor("1")
        current = voice
        let accidentals = new Map<string, number>()
        let tuplet: { factor: number, remaining: number } | undefined
        let index = 0
        const length = (): number => {
            const match = /^(\d*)(\/*)(\d*)/.exec(line.slice(index))
            const text = match?.[0] ?? ""
            index += text.length
            if (text.length === 0) {return 1}
            const numerator = match![1] === "" ? 1 : Number(match![1])
            const slashes = match![2].length
            if (slashes === 0) {return numerator}
            const denominator = match![3] === "" ? 2 ** slashes : Number(match![3])
            return numerator / denominator
        }
        const pitchAt = (): number | undefined => {
            const match = /^(\^\^|\^|__|_|=)?([A-Ga-g])([',]*)/.exec(line.slice(index))
            if (match === null) {return undefined}
            index += match[0].length
            const letter = match[2].toUpperCase()
            const octaves = (match[2] === match[2].toLowerCase() ? 1 : 0) + [...match[3]].reduce((sum, mark) => sum + (mark === "'" ? 1 : -1), 0)
            const slot = `${letter}${octaves}`
            if (match[1] !== undefined) {
                accidentals.set(slot, {"^^": 2, "^": 1, "__": -2, "_": -1, "=": 0}[match[1]] ?? 0)
            }
            const accidental = accidentals.get(slot) ?? signature[letter] ?? 0
            return 60 + 12 * octaves + LetterSemitones[letter] + accidental
        }
        const advance = (units: number) => {
            let beats = units * unit * 4
            if (tuplet !== undefined) {
                beats *= tuplet.factor
                if (--tuplet.remaining <= 0) {tuplet = undefined}
            }
            return beats
        }
        const sound = (pitches: number[], beats: number) => {
            const start = voice.position
            const tied = voice.tie
            voice.tie = false
            pitches.forEach(pitch => {
                const previous = tied ? [...voice.notes].reverse().find(note => note[2] === pitch && Math.abs(note[0] + note[1] - start) < 1e-6) : undefined
                if (previous !== undefined) {previous[1] += beats} else {voice.notes.push([start, beats, pitch])}
            })
            voice.lastNotes = pitches
            voice.position += beats
        }
        while (index < line.length) {
            const char = line[index]
            if (char === "%") {break}
            if (char === "\"") {
                const end = line.indexOf("\"", index + 1)
                const symbol = line.slice(index + 1, end < 0 ? line.length : end).trim()
                index = end < 0 ? line.length : end + 1
                if (/^[A-G]/.test(symbol)) {chords.push({start: voice.position, symbol})}
                continue
            }
            if (char === "!" || char === "+") {
                const end = line.indexOf(char, index + 1)
                index = end < 0 ? index + 1 : end + 1
                continue
            }
            if (char === "{") {
                const end = line.indexOf("}", index)
                index = end < 0 ? line.length : end + 1
                continue
            }
            if (char === "[" && /^\[[A-Za-z]:/.test(line.slice(index))) {
                const end = line.indexOf("]", index)
                const content = line.slice(index + 1, end < 0 ? line.length : end)
                index = end < 0 ? line.length : end + 1
                field(content[0], content.slice(2), true)
                continue
            }
            if (char === "|" || char === ":" || (char === "[" && /^\[\d/.test(line.slice(index))) || char === "]") {
                accidentals = new Map()
                index++
                while (index < line.length && /[|:\]\d]/.test(line[index])) {index++}
                continue
            }
            if (char === "(") {
                const match = /^\((\d)(?::(\d*))?(?::(\d*))?/.exec(line.slice(index))
                if (match !== null) {
                    const p = Number(match[1])
                    const q = match[2] !== undefined && match[2] !== "" ? Number(match[2]) : p === 3 || p === 6 ? 2 : p === 2 || p === 4 || p === 8 ? 3 : 2
                    const r = match[3] !== undefined && match[3] !== "" ? Number(match[3]) : p
                    tuplet = {factor: q / p, remaining: r}
                    index += match[0].length
                } else {
                    index++
                }
                continue
            }
            if (char === "-") {
                voice.tie = true
                index++
                continue
            }
            if (char === "z" || char === "x") {
                index++
                voice.tie = false
                voice.position += advance(length())
                continue
            }
            if (char === "Z" || char === "X") {
                index++
                const match = /^\d+/.exec(line.slice(index))
                index += match?.[0].length ?? 0
                voice.tie = false
                voice.position += (match === null ? 1 : Number(match[0])) * beatsPerBar
                continue
            }
            if (char === "[") {
                index++
                const pitches: number[] = []
                let inner = 0
                while (index < line.length && line[index] !== "]") {
                    const pitch = pitchAt()
                    if (pitch === undefined) {
                        index++
                        continue
                    }
                    const noteLength = length()
                    inner = Math.max(inner, noteLength)
                    pitches.push(pitch)
                    if (line[index] === "-") {index++}
                }
                index++
                const outer = length()
                if (pitches.length > 0) {sound(pitches, advance((inner || 1) * outer))}
                if (line[index] === "-") {
                    voice.tie = true
                    index++
                }
                continue
            }
            const pitch = pitchAt()
            if (pitch !== undefined) {
                let units = length()
                // Broken rhythm: a> b is dotted, a< b the reverse.
                if (line[index] === ">" || line[index] === "<") {
                    const count = /^[<>]+/.exec(line.slice(index))![0]
                    index += count.length
                    const factor = 1 - 0.5 ** count.length
                    const longer = count[0] === ">"
                    units = units * (longer ? 1 + factor : 1 - factor)
                    sound([pitch], advance(units))
                    const nextPitch = pitchAt()
                    if (nextPitch !== undefined) {
                        const nextUnits = length()
                        sound([nextPitch], advance(nextUnits * (longer ? 1 - factor : 1 + factor)))
                    }
                    continue
                }
                sound([pitch], advance(units))
                continue
            }
            index++
        }
    }
    for (const raw of abc.split(/\r?\n/)) {
        const line = raw.trim()
        if (line.length === 0) {continue}
        if (line.startsWith("%")) {
            const name = line.replace(/^%+/, "").trim()
            if (name.length > 0 && !name.startsWith("%")) {sectionMarks.push({name, start: furthest()})}
            continue
        }
        const header = /^([A-Za-z]):(.*)$/.exec(line)
        if (header !== null) {
            field(header[1], header[2], false)
            continue
        }
        body(line)
    }
    const lengthBeats = round(furthest())
    const bars = beatsPerBar > 0 ? Math.round(lengthBeats / beatsPerBar * 1000) / 1000 : 0
    const sorted = [...chords].sort((left, right) => left.start - right.start)
    const merged = sorted.filter((chord, index) => index === 0 || chord.symbol !== sorted[index - 1].symbol)
    const chordList = merged.map((chord, index): ScoreChord => {
        const end = index + 1 < merged.length ? merged[index + 1].start : lengthBeats
        return [round(chord.start), round(end - chord.start), chord.symbol, chordPitches(chord.symbol)]
    }).filter(chord => chord[1] > 0)
    const marks = sectionMarks.filter((mark, index) => index + 1 >= sectionMarks.length || sectionMarks[index + 1].start > mark.start)
    const sections: ScoreSection[] = marks.map((mark, index) => {
        const end = index + 1 < marks.length ? marks[index + 1].start : lengthBeats
        return {
            name: mark.name, startBeats: round(mark.start), lengthBeats: round(end - mark.start),
            startBar: Math.round(mark.start / beatsPerBar * 1000) / 1000, bars: Math.round((end - mark.start) / beatsPerBar * 1000) / 1000
        }
    }).filter(section => section.lengthBeats > 0)
    const parts: ScorePart[] = [...voices.values()].map(voice => {
        const notes = voice.notes.filter(note => note[1] > 0).map(([start, beats, pitch]): ScoreNote => [round(start), round(beats), pitch])
        const pitches = notes.map(note => note[2])
        return {
            name: voice.name, notes,
            ...(pitches.length > 0 ? {lowestPitch: Math.min(...pitches), highestPitch: Math.max(...pitches)} : {})
        }
    })
    return {bpm, meter, key, beatsPerBar, bars, lengthBeats, sections, chords: chordList, parts}
}
