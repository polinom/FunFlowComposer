import {readFileSync} from "node:fs"
import * as path from "node:path"
import {isDefined, Option, Optional} from "@opendaw/lib-std"
import {AudioData} from "@opendaw/lib-dsp"
import {StemSeparationTask} from "@funflow/inference-lib/tasks/StemSeparationTask"
import {TempoDetectionOutput, TempoDetectionTask} from "@funflow/inference-lib/tasks/TempoDetectionTask"
import {TaskDefinition} from "@funflow/inference-lib/Task"
import {runMuScriptor} from "@funflow/inference-lib/muscriptor/Runtime"
import {MuScriptorNote} from "@funflow/inference-lib/muscriptor/types"
import {ModelManifest} from "./manifest"
import {ensureModels} from "./models"
import {NodeSession, openSession} from "./ort"
import {registerModelPath} from "./webgpu-shim"
import {clampRange, encodePlanarWav, mixdown, planar, resample, sliceChannels} from "./audio"

export const StemNames = ["drums", "bass", "other", "vocals"] as const
export type StemName = typeof StemNames[number]
export const StemSampleRate = 44100

type JobBase = { readonly inputUrl: string, readonly modelUrls: Readonly<Record<string, string>>, readonly resultUrl: string }
export type ModelJob =
    | JobBase & { readonly kind: "tempo", readonly fromSeconds?: number, readonly toSeconds?: number }
    | JobBase & { readonly kind: "stems", readonly stemUrls: Readonly<Record<StemName, string>>, readonly maxSeconds: number }
    | JobBase & { readonly kind: "transcribe", readonly fromSeconds?: number, readonly toSeconds?: number, readonly maxSeconds: number }

export type StemInfo = { readonly name: StemName, readonly duration: number, readonly sampleRate: number, readonly channels: number, readonly bytes: number }
export type ModelResult =
    | { readonly kind: "tempo", readonly fromSeconds: number, readonly toSeconds: number } & TempoDetectionOutput
    | { readonly kind: "stems", readonly stems: ReadonlyArray<StemInfo> }
    | { readonly kind: "transcribe", readonly fromSeconds: number, readonly toSeconds: number, readonly notes: ReadonlyArray<MuScriptorNote> }

export type Uploader = (url: string, body: Uint8Array<ArrayBuffer>, contentType: string) => Promise<void>

const sessions = new Map<string, NodeSession>()

const sessionFor = async (key: string, modelPath: string): Promise<NodeSession> => {
    const cached = sessions.get(key)
    if (isDefined(cached)) {return cached}
    const session = await openSession(modelPath)
    sessions.set(key, session)
    return session
}

const runTask = async <I, O>(task: TaskDefinition<I, O>, directory: string, input: I): Promise<O> => {
    const session = await sessionFor(task.key, path.join(directory, "model.onnx"))
    return task.run(input, {session: session.run, progress: () => {}, signal: Option.None, inputNames: session.inputNames, outputNames: session.outputNames})
}

const limitRange = (audio: AudioData, fromSeconds: Optional<number>, toSeconds: Optional<number>, maxSeconds: number) => {
    const range = clampRange(audio, fromSeconds, toSeconds)
    if (range.toSeconds - range.fromSeconds > maxSeconds + 0.01) {throw new Error(`The selected range is longer than ${maxSeconds} seconds`)}
    return range
}

export const runJob = async (job: ModelJob, audio: AudioData, upload: Uploader): Promise<ModelResult> => {
    const directory = await ensureModels(job.kind, job.modelUrls)
    switch (job.kind) {
        case "tempo": {
            const range = clampRange(audio, job.fromSeconds, job.toSeconds)
            const output = await runTask(TempoDetectionTask, directory, {audio: mixdown(sliceChannels(audio, range)), sampleRate: audio.sampleRate})
            return {kind: "tempo", ...range, ...output}
        }
        case "stems": {
            const duration = audio.numberOfFrames / audio.sampleRate
            if (duration > job.maxSeconds + 0.01) {throw new Error(`Stem separation is limited to ${job.maxSeconds} seconds of audio`)}
            const source = audio.frames.slice(0, 2).map(channel => resample(channel, audio.sampleRate, StemSampleRate))
            const channels = source.length === 1 ? 1 : 2
            const output = await runTask(StemSeparationTask, directory, {audio: planar(source), channels, sampleRate: StemSampleRate})
            const stems: Array<StemInfo> = []
            for (const name of StemNames) {
                const wav = new Uint8Array(encodePlanarWav(output[name], channels, StemSampleRate))
                await upload(job.stemUrls[name], wav, "audio/wav")
                stems.push({name, duration: output[name].length / channels / StemSampleRate, sampleRate: StemSampleRate, channels, bytes: wav.byteLength})
            }
            return {kind: "stems", stems}
        }
        case "transcribe": {
            const range = limitRange(audio, job.fromSeconds, job.toSeconds, job.maxSeconds)
            const assets: Record<string, Uint8Array> = {}
            for (const {file} of ModelManifest.transcribe) {
                const bytes = file.endsWith(".data") ? new Uint8Array(0) : new Uint8Array(readFileSync(path.join(directory, file)))
                registerModelPath(bytes, path.join(directory, file))
                assets[file] = bytes
            }
            const notes = await runMuScriptor({channels: audio.frames, sampleRate: audio.sampleRate, start: range.fromSeconds, end: range.toSeconds}, assets,
                ({phase, value}) => console.info(`muscriptor ${phase} ${Math.round(value * 100)}%`))
            return {kind: "transcribe", ...range, notes: notes.map(note => ({...note, start: note.start + range.fromSeconds, end: note.end + range.fromSeconds}))}
        }
    }
}
