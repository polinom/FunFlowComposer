import {isDefined} from "@opendaw/lib-std"
import {UpdateTask} from "@opendaw/lib-box"
import {BoxIO} from "@opendaw/studio-boxes"
import {ApiImpl, ProjectImpl, Sample, ScriptGlobals, ScriptHostProtocol} from "@opendaw/studio-scripting"

export type ScriptInput = { buffer: ArrayBuffer, name: string, code: string, samples: ReadonlyArray<Sample> }
export type PreparedScript = { updates: ReadonlyArray<UpdateTask<BoxIO.TypeMap>>, origin: Int8Array, value: unknown }

export const MaxUpdates = 20000
export const MaxResultLength = 8000

const forbidden = (): never => {
    throw new Error("Unsupported in the local runner: project replacement, dialogs, media import/export and rendering are unavailable. Use the MCP tools for samples and audio.")
}

export const prepareScript = async (input: ScriptInput): Promise<PreparedScript> => {
    const protocol: ScriptHostProtocol = {
        fetchProject: async () => ({buffer: input.buffer, name: input.name}), hasProject: async () => true,
        openProject: forbidden, applyUpdates: forbidden, showInfo: forbidden, showDialog: forbidden, addSample: forbidden,
        listSamples: async () => input.samples, renderMixdown: forbidden, saveFile: forbidden
    }
    const api = new ApiImpl(protocol)
    const project = await api.getProject() as ProjectImpl
    api.getProject = async () => project
    api.newProject = forbidden
    const globals = ScriptGlobals.create(api, {sampleRate: 48000, baseFrequency: project.baseFrequency})
    const AsyncFunction = (async () => {}).constructor as new (...args: Array<string>) => (...args: Array<unknown>) => Promise<unknown>
    const value = await new AsyncFunction(...Object.keys(globals), input.code)(...Object.values(globals))
    if (project.name !== input.name) {throw new Error("Project names are fixed in local scripts")}
    project.validate()
    const origin = project.context.origin
    if (!isDefined(origin)) {throw new Error("The script project was not recording")}
    const updates = project.context.takeUpdates()
    if (updates.length > MaxUpdates) {throw new Error(`Script exceeded ${MaxUpdates} graph updates`)}
    const json = JSON.stringify(value ?? null)
    if (!isDefined(json) || json.length > MaxResultLength) {throw new Error(`Return a JSON value no larger than ${MaxResultLength} characters`)}
    return {updates, origin, value: JSON.parse(json)}
}
