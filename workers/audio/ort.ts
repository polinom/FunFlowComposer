import {availableParallelism} from "node:os"
import * as ort from "onnxruntime-node"
import {panic} from "@opendaw/lib-std"
import {SessionRun, Tensor, TensorMap} from "@funflow/inference-lib/Tensor"

export type NodeSession = { readonly run: SessionRun, readonly inputNames: ReadonlyArray<string>, readonly outputNames: ReadonlyArray<string>, release(): Promise<void> }

export const sessionOptions = (): ort.InferenceSession.SessionOptions =>
    ({executionProviders: ["cpu"], graphOptimizationLevel: "all", intraOpNumThreads: availableParallelism()})

const fromOrt = (value: ort.OnnxValue): Tensor => {
    const {data, type, dims} = value as ort.Tensor
    if (data instanceof Float32Array && type === "float32") {return {type, data, dims: [...dims]}}
    if (data instanceof Int32Array && type === "int32") {return {type, data, dims: [...dims]}}
    if (data instanceof BigInt64Array && type === "int64") {return {type, data, dims: [...dims]}}
    return panic(`Unsupported tensor output type: ${type}`)
}

export const openSession = async (modelPath: string): Promise<NodeSession> => {
    const session = await ort.InferenceSession.create(modelPath, sessionOptions())
    const run: SessionRun = async (feeds: TensorMap): Promise<TensorMap> => {
        const inputs = Object.fromEntries(Object.entries(feeds).map(([name, {type, data, dims}]) => [name, new ort.Tensor(type, data, [...dims])]))
        const output = await session.run(inputs)
        return Object.fromEntries(Object.entries(output).map(([name, value]) => [name, fromOrt(value)]))
    }
    return {run, inputNames: session.inputNames, outputNames: session.outputNames, release: () => session.release()}
}
