import {StemSeparationTask} from "@funflow/inference-lib/tasks/StemSeparationTask"
import {TempoDetectionTask} from "@funflow/inference-lib/tasks/TempoDetectionTask"
import {MUSCRIPTOR_ASSETS} from "@funflow/inference-lib/muscriptor/Model"
import {ModelDescriptor} from "@funflow/inference-lib/Task"

export type ModelKind = "stems" | "tempo" | "transcribe"
export type ModelFile = { readonly file: string, readonly path: string, readonly sha256: string, readonly bytes: number, readonly upstream: string }

const opendawAsset = (file: string, descriptor: ModelDescriptor): ModelFile => ({
    file, path: descriptor.url.replace(/^https:\/\/assets\.opendaw\.studio\/models\//, ""),
    sha256: descriptor.sha256, bytes: descriptor.bytes, upstream: descriptor.url
})

export const ModelManifest: Readonly<Record<ModelKind, ReadonlyArray<ModelFile>>> = {
    stems: [opendawAsset("model.onnx", StemSeparationTask.model)],
    tempo: [opendawAsset("model.onnx", TempoDetectionTask.model)],
    transcribe: Object.entries(MUSCRIPTOR_ASSETS).map(([file, descriptor]) => ({
        file, path: `muscriptor/${descriptor.version}/${file}`, sha256: descriptor.sha256, bytes: descriptor.bytes, upstream: descriptor.url
    }))
}
