import * as ort from "onnxruntime-node"
import {isDefined} from "@opendaw/lib-std"
import {sessionOptions} from "./ort"

const modelPaths = new WeakMap<Uint8Array, string>()

export const registerModelPath = (bytes: Uint8Array, path: string): void => {modelPaths.set(bytes, path)}

// Stands in for onnxruntime-web/webgpu: loads from disk so ORT finds the external .data file beside the model.
export const InferenceSession = {
    create: (model: Uint8Array, _options?: unknown): Promise<ort.InferenceSession> => {
        const path = modelPaths.get(model)
        return isDefined(path) ? ort.InferenceSession.create(path, sessionOptions()) : ort.InferenceSession.create(model, sessionOptions())
    }
}

export const Tensor = ort.Tensor
