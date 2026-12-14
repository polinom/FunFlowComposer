import {AudioData, BiquadCoeff, BiquadStack, SampleRateConverter, WavFile} from "@opendaw/lib-dsp"

export type Range = { readonly fromSeconds: number, readonly toSeconds: number }

export const decodeWav = (bytes: ArrayBuffer): AudioData => WavFile.decodeFloats(bytes)

export const clampRange = (audio: AudioData, fromSeconds: number = 0, toSeconds: number = Number.POSITIVE_INFINITY): Range => {
    const duration = audio.numberOfFrames / audio.sampleRate
    const from = Math.max(0, Math.min(fromSeconds, duration)), to = Math.min(duration, Math.max(toSeconds, from))
    if (to - from < 0.1) {throw new Error("The selected range is shorter than 0.1 seconds")}
    return {fromSeconds: from, toSeconds: to}
}

export const sliceChannels = (audio: AudioData, {fromSeconds, toSeconds}: Range): ReadonlyArray<Float32Array> => {
    const first = Math.floor(fromSeconds * audio.sampleRate), last = Math.min(audio.numberOfFrames, Math.ceil(toSeconds * audio.sampleRate))
    return audio.frames.map(channel => channel.slice(first, last))
}

export const mixdown = (channels: ReadonlyArray<Float32Array>): Float32Array => {
    const mono = new Float32Array(channels[0]?.length ?? 0)
    for (const channel of channels) {for (let index = 0; index < mono.length; index++) {mono[index] += channel[index] / channels.length}}
    return mono
}

const lowpass = (signal: Float32Array, sampleRate: number, cutoffHz: number): Float32Array => {
    const coeff = new BiquadCoeff().setLowpassParams(cutoffHz / sampleRate)
    const stack = new BiquadStack(4)
    const forward = new Float32Array(signal.length)
    stack.process(coeff, signal, forward, 0, signal.length)
    forward.reverse()
    const backward = new Float32Array(signal.length)
    stack.reset()
    stack.process(coeff, forward, backward, 0, backward.length)
    return backward.reverse()
}

export const resample = (signal: Float32Array, from: number, to: number): Float32Array => {
    if (from === to) {return signal}
    const source = from > to ? lowpass(signal, from, to * 0.45) : signal
    return SampleRateConverter.convert(source, from, to)
}

export const planar = (channels: ReadonlyArray<Float32Array>): Float32Array => {
    const length = channels[0]?.length ?? 0
    const result = new Float32Array(length * channels.length)
    channels.forEach((channel, index) => result.set(channel.subarray(0, length), index * length))
    return result
}

export const encodePlanarWav = (data: Float32Array, channels: number, sampleRate: number): ArrayBuffer => {
    const length = data.length / channels
    return WavFile.encodeFloats({sampleRate, length, numberOfChannels: channels, getChannelData: channel => data.subarray(channel * length, (channel + 1) * length)})
}
