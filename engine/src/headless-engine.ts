import {readFileSync} from "node:fs"
import * as path from "node:path"
import {isDefined, Nullable, Optional, tryCatch, UUID} from "@opendaw/lib-std"
import {AudioData, RenderQuantum} from "@opendaw/lib-dsp"
import {UpdateTask} from "@opendaw/lib-box"
import {ApparatDeviceBox, BoxIO, SpielwerkDeviceBox, WerkstattDeviceBox} from "@opendaw/studio-boxes"
import {EngineToClient, ProjectSkeleton, ScriptCompiler, SoundfontBank, WclapBundle} from "@opendaw/studio-adapters"
import {SoundBankLoader} from "spessasynth_core"
import {describeEngineTrap, drainResourceRequests, instantiateWasmEngine} from "../../node_modules/@opendaw/studio-core-wasm/dist/boot"
import {COMPOSITES, createEngineMemory, DEVICES, EFFECT_COMPOSITES} from "../../node_modules/@opendaw/studio-core-wasm/dist/engine-modules"
import {EngineExports, settleCompensation, takeReportMessage} from "../../node_modules/@opendaw/studio-core-wasm/dist/engine-exports"
import {serializeUpdateTasks} from "../../node_modules/@opendaw/studio-core-wasm/dist/sync/serialize-update-tasks"

export const SampleRate = 48000

export type PlainAudio = { sampleRate: number, numberOfFrames: number, numberOfChannels: number, frames: Array<Float32Array> }

export type EngineInput = {
    project: ArrayBuffer
    wasmDir: string
    samples: Record<string, PlainAudio>
    soundfonts: Record<string, ArrayBuffer>
    stems: ReadonlyArray<string>
    endPPQN: number
    maxFrames: number
}

export type EngineOutput = { channels: Array<Float32Array>, frames: number, positions: Float32Array, log: Array<string> }

type ScriptDeviceConfig = { header: string, registry: string, fn: string }

const scriptDeviceConfig = (box: unknown): Optional<ScriptDeviceConfig> =>
    box instanceof ApparatDeviceBox ? {header: "apparat", registry: "apparatProcessors", fn: "apparat"}
        : box instanceof WerkstattDeviceBox ? {header: "werkstatt", registry: "werkstattProcessors", fn: "werkstatt"}
            : box instanceof SpielwerkDeviceBox ? {header: "spielwerk", registry: "spielwerkProcessors", fn: "spielwerk"} : undefined

const registerScriptDevices = (skeleton: ProjectSkeleton): void => {
    for (const box of skeleton.boxGraph.boxes()) {
        const config = scriptDeviceConfig(box)
        if (!isDefined(config)) {continue}
        const code = (box as ApparatDeviceBox).code.getValue()
        const match = code.match(/^\/\/ @\w+ js \d+ (\d+)\n/)
        if (!isDefined(match)) {continue}
        new Function(ScriptCompiler.wrap({headerTag: config.header, registryName: config.registry, functionName: config.fn},
            UUID.toString(box.address.uuid), parseInt(match[1]), code.slice(match[0].length)))()
    }
}

const engineToClient = (input: EngineInput, log: Array<string>): EngineToClient => {
    const ignore = (): void => {}
    return {
        log: message => log.push(message), error: reason => log.push(`error: ${String(reason)}`), deviceMessage: ignore,
        fetchAudio: async (uuid: UUID.Bytes): Promise<AudioData> => {
            const audio = input.samples[UUID.toString(uuid)]
            if (!isDefined(audio)) {throw new Error(`sample ${UUID.toString(uuid)} is not available in the local runner`)}
            return audio as unknown as AudioData
        },
        fetchSoundfont: async (uuid: UUID.Bytes): Promise<SoundfontBank.Bank> => {
            const bytes = input.soundfonts[UUID.toString(uuid)]
            if (!isDefined(bytes)) {throw new Error(`soundfont ${UUID.toString(uuid)} is not available in the local runner`)}
            return SoundfontBank.from(SoundBankLoader.fromArrayBuffer(bytes), bytes)
        },
        fetchNamWasm: async (): Promise<ArrayBuffer> => {
            const bytes = readFileSync(path.join(input.wasmDir, "nam.wasm"))
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        },
        fetchWclapBundle: (_url: string): Promise<WclapBundle> => Promise.reject(new Error("WCLAP plugins are bypassed in headless renders")),
        wclapSend: ignore, wclapState: ignore, wclapParams: ignore, wclapParam: ignore, wclapHovered: ignore,
        wclapResizeGui: ignore, wclapShowGui: ignore, wclapHideGui: ignore, wclapStatus: ignore, wclapRequestSave: ignore,
        notice: ignore, transportAnchors: ignore, notifyClipSequenceChanges: ignore, switchMarkerState: (_state: Nullable<[UUID.Bytes, number]>) => {}, recordingStarted: ignore, ready: ignore
    }
}

const compile = (wasmDir: string, file: string): Promise<WebAssembly.Module> =>
    WebAssembly.compile(readFileSync(path.join(wasmDir, file)))

const writeStems = (engine: EngineExports, memory: WebAssembly.Memory, stems: ReadonlyArray<string>): void => {
    const recordsPtr = engine.input_reserve(stems.length * 20)
    const view = new DataView(memory.buffer, recordsPtr, stems.length * 20)
    stems.forEach((uuid, index) => {
        new Uint8Array(memory.buffer, recordsPtr + index * 20, 16).set(UUID.parse(uuid))
        view.setUint32(index * 20 + 16, 1, true)
    })
    engine.set_stem_export(stems.length, 0)
}

export const renderProject = async (input: EngineInput): Promise<EngineOutput> => {
    (globalThis as unknown as { sampleRate: number }).sampleRate = SampleRate
    const log: Array<string> = []
    const skeleton = ProjectSkeleton.decode(input.project)
    registerScriptDevices(skeleton)
    const [engineModule, ...deviceModules] = await Promise.all([compile(input.wasmDir, "engine.wasm"),
        ...DEVICES.map(device => compile(input.wasmDir, device.url.replace(/^\/wasm\//, "")))])
    const memory = createEngineMemory()
    const client = engineToClient(input, log)
    const {engine} = instantiateWasmEngine({
        engineModule, deviceModules, deviceBoxTypes: DEVICES.map(device => device.boxType), composites: COMPOSITES, effectComposites: EFFECT_COMPOSITES
    }, memory, SampleRate, client)
    engine.set_metronome_enabled(0)
    const tasks: Array<UpdateTask<BoxIO.TypeMap>> = skeleton.boxGraph.boxes().map(box =>
        ({type: "new", name: box.name as keyof BoxIO.TypeMap, uuid: box.address.uuid, buffer: box.toArrayBuffer()}))
    const bytes = new Uint8Array(serializeUpdateTasks(tasks))
    new Uint8Array(memory.buffer, engine.input_reserve(bytes.length), bytes.length).set(bytes)
    if (engine.apply_updates(bytes.length) !== 0) {throw new Error("The engine rejected the project")}
    if (input.stems.length > 0) {writeStems(engine, memory, input.stems)}
    if (engine.bind() !== 0) {throw new Error("The project has no timeline")}
    const pending: Set<Promise<unknown>> = new Set()
    drainResourceRequests(engine, memory, client, pending, SampleRate, reason => log.push(String(describeEngineTrap(engine, memory, reason))))
    await Promise.all(pending)
    const numberOfChannels = input.stems.length > 0 ? input.stems.length * 2 : 2
    const renderQuantum = (out: Array<Float32Array>): void => {
        const rendered = tryCatch(() => engine.render())
        if (rendered.status === "failure") {throw describeEngineTrap(engine, memory, rendered.error)}
        takeReportMessage(engine, memory).ifSome(message => {throw new Error(`engine: ${message}`)})
        const buffer = memory.buffer
        if (input.stems.length > 0) {
            const staging = new Float32Array(buffer, engine.stem_output_ptr(), numberOfChannels * RenderQuantum)
            out.forEach((channel, index) => channel.set(staging.subarray(index * RenderQuantum, (index + 1) * RenderQuantum)))
            return
        }
        const pointer = engine.output_ptr()
        out[0].set(new Float32Array(memory.buffer, pointer, RenderQuantum))
        out[1].set(new Float32Array(memory.buffer, pointer + RenderQuantum * Float32Array.BYTES_PER_ELEMENT, RenderQuantum))
    }
    const scratch = Array.from({length: numberOfChannels}, () => new Float32Array(RenderQuantum))
    let latency = settleCompensation(engine, SampleRate, 0, true, () => renderQuantum(scratch))
    const channels = Array.from({length: numberOfChannels}, () => new Float32Array(input.maxFrames))
    const positions = new Float32Array(Math.ceil(input.maxFrames / RenderQuantum) + 1)
    const position = (): number => new DataView(memory.buffer, engine.engine_state_ptr(), engine.engine_state_len()).getFloat32(0)
    let frames = 0
    while (frames < input.maxFrames && position() < input.endPPQN) {
        const quantumPosition = position()
        renderQuantum(scratch)
        const start = Math.min(latency, RenderQuantum)
        latency -= start
        if (start === RenderQuantum) {continue}
        positions[Math.floor(frames / RenderQuantum)] = quantumPosition
        const count = Math.min(RenderQuantum - start, input.maxFrames - frames)
        scratch.forEach((channel, index) => channels[index].set(channel.subarray(start, start + count), frames))
        frames += count
    }
    return {channels: channels.map(channel => channel.slice(0, frames)), frames, positions, log}
}
