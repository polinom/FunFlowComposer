import * as Y from "yjs"
import {Option} from "@opendaw/lib-std"
import {BoxGraph} from "@opendaw/lib-box"
import {BoxIO} from "@opendaw/studio-boxes"
import {ProjectSkeleton} from "@opendaw/studio-adapters"
import {YSync} from "../../node_modules/@opendaw/studio-core/dist/ysync/YSync"

export type Room = {
    readonly doc: Y.Doc
    readonly boxGraph: BoxGraph<BoxIO.TypeMap>
    readonly skeleton: ProjectSkeleton
    takeUpdate(): Option<Uint8Array>
    terminate(): void
}

const track = (doc: Y.Doc): (() => Option<Uint8Array>) => {
    const updates: Array<Uint8Array> = []
    doc.on("update", (update: Uint8Array) => updates.push(update))
    return () => {
        if (updates.length === 0) {return Option.None}
        const merged = Y.mergeUpdates(updates)
        updates.length = 0
        return Option.wrap(merged)
    }
}

export const openRoom = async (state: Uint8Array): Promise<Room> => {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, state)
    const boxes = doc.getMap("boxes")
    if (boxes.size === 0) {throw new Error("The project room is empty")}
    const takeUpdate = track(doc)
    const boxGraph = new BoxGraph<BoxIO.TypeMap>(Option.wrap(BoxIO.create))
    const sync = await YSync.joinRoom({boxGraph, boxes})
    const skeleton: ProjectSkeleton = {boxGraph, mandatoryBoxes: ProjectSkeleton.findMandatoryBoxes(boxGraph)}
    return {doc, boxGraph, skeleton, takeUpdate, terminate: () => {sync.terminate(); doc.destroy()}}
}

export const createRoom = async (): Promise<Uint8Array> => {
    const doc = new Y.Doc()
    const {boxGraph} = ProjectSkeleton.empty({createDefaultUser: false, createOutputMaximizer: true})
    const sync = await YSync.populateRoom({boxGraph, boxes: doc.getMap("boxes")})
    const state = Y.encodeStateAsUpdate(doc)
    sync.terminate()
    doc.destroy()
    return state
}
