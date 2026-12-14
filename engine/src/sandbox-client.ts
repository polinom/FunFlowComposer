import {fork} from "node:child_process"
import {isDefined} from "@opendaw/lib-std"
import * as path from "node:path"
import type {SandboxReply, SandboxRequest} from "./sandbox"

export type SandboxOptions = { bundleDir: string, timeoutMillis: number, memoryMb: number }

// Untrusted code runs in a fresh child per request: no environment, no writes, no child processes, reads only the bundle.
export const runSandboxed = <T>(request: SandboxRequest, {bundleDir, timeoutMillis, memoryMb}: SandboxOptions): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const child = fork(path.join(bundleDir, "sandbox.mjs"), [], {
            env: {}, serialization: "advanced", stdio: ["ignore", 2, 2, "ipc"],
            execArgv: ["--permission", `--allow-fs-read=${bundleDir}`, `--max-old-space-size=${memoryMb}`]
        })
        const timer = setTimeout(() => {child.kill("SIGKILL"); reject(new Error(`Exceeded the ${timeoutMillis / 1000} second limit; nothing was changed`))}, timeoutMillis)
        const finish = (): void => {clearTimeout(timer); if (!isDefined(child.exitCode)) {child.kill("SIGKILL")}}
        child.once("message", (message: SandboxReply) => {
            finish()
            if (message.ok) {resolve(message.result as T)} else {reject(new Error(message.error))}
        })
        child.once("exit", code => {finish(); reject(new Error(`The sandbox stopped unexpectedly (${code})`))})
        child.once("error", error => {finish(); reject(error)})
        child.send(request)
    })
