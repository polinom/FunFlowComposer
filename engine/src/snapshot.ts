import {BoxGraph, Field, PointerField, PrimitiveField} from "@opendaw/lib-box"
import {UUID} from "@opendaw/lib-std"

const PageBytes = 10_000
const MaxBytes = 32 * 1024 * 1024

export type Snapshot = { manifest: Record<string, unknown>, pages: Array<Array<unknown>> }

const encode = (value: unknown): string => JSON.stringify(value, (_key, entry) =>
    typeof entry === "number" && !Number.isFinite(entry) ? {$number: String(entry)} : entry)
const bytes = (value: unknown): number => Buffer.byteLength(encode(value))

const fieldJson = (field: Field): Record<string, unknown> => {
    const common = {key: field.fieldKey, name: field.fieldName, kind: field.constructor.name, deprecated: field.deprecated}
    if (field instanceof PointerField) {
        return {...common, target: field.targetVertex.mapOr(vertex => ({id: UUID.toString(vertex.address.uuid), path: Array.from(vertex.address.fieldKeys)}), null)}
    }
    if (field instanceof PrimitiveField) {
        const raw = field.getValue()
        return {...common, value: ArrayBuffer.isView(raw) ? Array.from(raw as unknown as ArrayLike<number>) : raw}
    }
    return {...common, fields: field.fields().map(fieldJson)}
}

export const snapshotEntities = (graph: BoxGraph): Array<Record<string, unknown>> =>
    graph.boxes().map(box => ({
        id: UUID.toString(box.address.uuid), type: box.name, ephemeral: box.ephemeral, resource: box.resource ?? null,
        tags: box.tags, fields: box.fields().map(fieldJson)
    }))

export const captureSnapshot = (graph: BoxGraph, header: { snapshotId: string, projectId: string, name: string, revision: string }): Snapshot => {
    const entities = snapshotEntities(graph)
    const counts: Record<string, number> = {}
    const pages: Array<Array<unknown>> = [[]]
    let total = 0
    let pageSize = 2
    const push = (record: unknown): void => {
        const size = bytes(record) + 1
        total += size
        if (total > MaxBytes) {throw new Error("The project snapshot exceeds 32 MB")}
        if (pageSize + size > PageBytes && pages[pages.length - 1].length > 0) {pages.push([]); pageSize = 2}
        pages[pages.length - 1].push(record)
        pageSize += size
    }
    for (const entity of entities) {
        counts[entity.type as string] = (counts[entity.type as string] ?? 0) + 1
        if (bytes({entity}) <= PageBytes - 2) {push({entity}); continue}
        const json = encode(entity)
        const pieces: Array<string> = []
        for (let offset = 0; offset < json.length; offset += 1000) {pieces.push(json.slice(offset, offset + 1000))}
        pieces.forEach((data, part) => push({fragment: {id: entity.id, encoding: "json-string", part, parts: pieces.length, data}}))
    }
    const manifest = {
        ...header, format: "opendaw-graph-json", formatVersion: 1, capturedAt: Date.now(),
        entityCount: entities.length, counts, pageCount: pages.length,
        coverage: "All graph boxes and fields, including persisted device code and asset references. Audio bytes are separate.",
        reconstruction: "Collect every page. Records with entity contain complete entities. For each fragmented ID, concatenate fragment.data in part order and JSON.parse to recover the entity. Pointer targets use entity ID plus numeric field path."
    }
    return {manifest, pages}
}
