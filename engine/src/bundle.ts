import JSZip from "jszip"
import {FloatArray, int, isDefined, UUID} from "@opendaw/lib-std"
import {Communicator, Messenger, Promises} from "@opendaw/lib-runtime"
import {WavFile} from "@opendaw/lib-dsp"
import {SamplePeakProtocol, SamplePeaks, SamplePeakWorker} from "@opendaw/lib-fusion"
import {AudioFileBox, SoundfontFileBox, WclapDeviceBox, WclapInstrumentBox, UserInterfaceBox, WclapMidiEffectBox} from "@opendaw/studio-boxes"
import {ProjectSkeleton} from "@opendaw/studio-adapters"
import {Room} from "./room"

export type BundleSample = { uuid: string, name: string, bpm: number }
export type BundleMeta = { name: string, created: string, modified: string }
export type BundleInput = {
    projectId: string, meta: BundleMeta, assetRoot: string,
    sampleUrls: Record<string, string>, samples: ReadonlyArray<BundleSample>
}
export type BundleOutput = { bytes: Uint8Array<ArrayBuffer>, missing: ReadonlyArray<string>, samples: int, soundfonts: int, plugins: int }
export type Download = (url: string) => Promise<ArrayBuffer>

const LocalScheme = "opfs:"

class PeakGenerator {
    static instance: PeakGenerator | undefined
    static get(): PeakGenerator {return this.instance ??= new PeakGenerator()}

    readonly #protocol: SamplePeakProtocol

    private constructor() {
        // the peak worker reads self.constructor.name, Node has no self
        if (!isDefined(globalThis.self)) {Object.assign(globalThis, {self: globalThis})}
        const name = `funflow-peaks-${UUID.toString(UUID.generate())}`
        SamplePeakWorker.install(Messenger.for(new BroadcastChannel(name)))
        this.#protocol = Communicator.sender<SamplePeakProtocol>(Messenger.for(new BroadcastChannel(name)).channel("peaks"),
            router => new class implements SamplePeakProtocol {
                generateAsync(progress: (value: number) => void, shifts: Uint8Array, frames: ReadonlyArray<FloatArray>,
                              numFrames: int, numChannels: int): Promise<ArrayBufferLike> {
                    return router.dispatchAndReturn(this.generateAsync, progress, shifts, frames, numFrames, numChannels)
                }
            })
    }

    generate(frames: ReadonlyArray<Float32Array>, numFrames: int): Promise<ArrayBufferLike> {
        return this.#protocol.generateAsync(() => {}, SamplePeaks.findBestFit(numFrames), frames, numFrames, frames.length)
    }
}

const nameOr = (name: string, fallback: string): string => name.length > 0 ? name : fallback

const sha256Id = async (bytes: ArrayBuffer): Promise<string> => UUID.toString(await UUID.sha256(bytes))

export const buildBundle = async (room: Room, input: BundleInput, download: Download): Promise<BundleOutput> => {
    const zip = new JSZip()
    const missing: Array<string> = []
    const boxes = room.boxGraph.boxes()
    const knownSamples = new Map(input.samples.map(sample => [sample.uuid, sample]))
    const audioFiles = boxes.filter(box => box instanceof AudioFileBox)
    const soundfontFiles = boxes.filter(box => box instanceof SoundfontFileBox)
    const plugins = boxes.filter(box => box instanceof WclapDeviceBox || box instanceof WclapInstrumentBox || box instanceof WclapMidiEffectBox)
    const remotePlugins = Array.from(new Set(plugins.map(box => box.url.getValue()).filter(url => url.length > 0 && !url.startsWith(LocalScheme))))
    const pluginIds = new Map<string, string>()
    await Promise.all(remotePlugins.map(async url => {
        const archive = await Promises.tryCatch(download(url))
        if (archive.status === "rejected") {missing.push(`plugin ${url}`); return}
        const id = await sha256Id(archive.value)
        pluginIds.set(url, id)
        zip.file(`wclap/${id}/bundle.tar.gz`, archive.value, {binary: true, compression: "STORE"})
    }))
    await Promise.all(audioFiles.map(async box => {
        const uuid = UUID.toString(box.address.uuid)
        const result = await Promises.tryCatch(download(input.sampleUrls[uuid] ?? `${input.assetRoot}/samples/${uuid}`))
        if (result.status === "rejected") {missing.push(`sample ${uuid}`); return}
        const audio = WavFile.decodeFloats(result.value)
        const frames = audio.frames.map(frame => new Float32Array(frame))
        const peaks = await PeakGenerator.get().generate(frames, audio.numberOfFrames)
        const known = knownSamples.get(uuid)
        const meta = {
            name: known?.name ?? nameOr(box.fileName.getValue(), uuid), bpm: known?.bpm ?? 0,
            duration: audio.numberOfFrames / audio.sampleRate, sample_rate: audio.sampleRate, origin: isDefined(known) ? "import" : "openDAW"
        }
        zip.file(`samples/${uuid}/audio.wav`, result.value, {binary: true, compression: "STORE"})
        zip.file(`samples/${uuid}/peaks.bin`, peaks as ArrayBuffer, {binary: true})
        zip.file(`samples/${uuid}/meta.json`, JSON.stringify(meta))
    }))
    await Promise.all(soundfontFiles.map(async box => {
        const uuid = UUID.toString(box.address.uuid)
        const url = `${input.assetRoot}/soundfonts/${uuid}`
        const result = await Promises.tryCatch(download(url))
        if (result.status === "rejected") {missing.push(`soundfont ${uuid}`); return}
        const meta = {name: nameOr(box.fileName.getValue(), uuid), size: result.value.byteLength, url: `https://assets.opendaw.studio/soundfonts/${uuid}`, license: "", origin: "openDAW"}
        zip.file(`soundfonts/${uuid}/soundfont.sf2`, result.value, {binary: true, compression: "STORE"})
        zip.file(`soundfonts/${uuid}/meta.json`, JSON.stringify(meta))
    }))
    const {rootBox} = room.skeleton.mandatoryBoxes
    room.boxGraph.beginTransaction()
    plugins.forEach(box => {
        const id = pluginIds.get(box.url.getValue())
        if (isDefined(id)) {box.url.setValue(`${LocalScheme}${id}`)}
    })
    // server rooms have no user, and openDAW opens a bundle by following its first user
    if (rootBox.users.pointerHub.incoming().length === 0) {UserInterfaceBox.create(room.boxGraph, UUID.generate(), box => box.root.refer(rootBox.users))}
    room.boxGraph.endTransaction()
    zip.file("version", "1")
    zip.file("uuid", UUID.parse(input.projectId), {binary: true})
    zip.file("project.od", ProjectSkeleton.encode(room.boxGraph) as ArrayBuffer, {binary: true})
    zip.file("meta.json", JSON.stringify({artist: "", description: "", tags: [], ...input.meta}, null, 2))
    const bytes = await zip.generateAsync({type: "uint8array", compression: "DEFLATE", compressionOptions: {level: 6}})
    return {bytes: bytes as Uint8Array<ArrayBuffer>, missing, samples: audioFiles.length, soundfonts: soundfontFiles.length, plugins: remotePlugins.length}
}
