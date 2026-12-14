import {Promises} from "@opendaw/lib-runtime"
import {prepareScript, ScriptInput} from "./prepare-script"
import {EngineInput, renderProject} from "./headless-engine"

export type SandboxRequest = { kind: "script", input: ScriptInput } | { kind: "render", input: EngineInput }
export type SandboxReply = { ok: true, result: unknown } | { ok: false, error: string }

const reply = (message: SandboxReply): void => {process.send?.(message, () => process.exit(0))}

process.once("message", async (request: SandboxRequest) => {
    const work: Promise<unknown> = request.kind === "script" ? prepareScript(request.input) : renderProject(request.input)
    const {status, value, error} = await Promises.tryCatch(work)
    if (status === "resolved") {reply({ok: true, result: value})}
    else {reply({ok: false, error: String(error instanceof Error ? error.message : error).slice(0, 1000)})}
})
