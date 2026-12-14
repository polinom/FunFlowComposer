import {applyUpdateTasks, BoxGraph} from "@opendaw/lib-box"
import {Arrays, isDefined, Optional, UUID} from "@opendaw/lib-std"
import {BoxIO, TidalDeviceBox, WclapDeviceBox, WclapInstrumentBox, WclapParameterBox} from "@opendaw/studio-boxes"
import {ProjectSkeleton} from "@opendaw/studio-adapters"
import {Sample} from "@opendaw/studio-scripting"
import {PreparedScript} from "./prepare-script"
import {Room} from "./room"

export const MaxEntityChanges = 5000

export const graphRevision = (graph: BoxGraph<BoxIO.TypeMap>): string =>
    Array.from(graph.checksum(), value => (value & 255).toString(16).padStart(2, "0")).join("")

export type ScriptOutcome = {
    status: "committed" | "preview", updateCount: number, createdIds: Array<string>, deletedIds: Array<string>, value: unknown
}

const validateBox = (box: unknown, previousGraph: BoxGraph<BoxIO.TypeMap>): void => {
    if (box instanceof TidalDeviceBox) {
        const rate = box.rate.getValue()
        if (!Number.isInteger(rate) || rate < 0 || rate > 16) {throw new Error("Invalid Tidal rate: expected a duration index (integer 0-16)")}
    }
    if (box instanceof WclapParameterBox) {
        const previous = previousGraph.findBox(box.address.uuid).unwrapOrNull()
        if (!(previous instanceof WclapParameterBox)) {throw new Error("WCLAP parameter metadata must come from the live engine")}
        for (const name of ["label", "clapId", "min", "max", "flags", "defaultValue", "module"] as const) {
            if (box[name].getValue() !== previous[name].getValue()) {throw new Error("WCLAP parameter metadata is read-only")}
        }
        const value = box.value.getValue()
        if (value !== previous.value.getValue() && ((previous.flags.getValue() & 12) !== 0 || !Number.isFinite(value)
            || value < previous.min.getValue() || value > previous.max.getValue()
            || ((previous.flags.getValue() & 1) !== 0 && !Number.isInteger(value)))) {throw new Error("Invalid WCLAP parameter value")}
    }
    if (box instanceof WclapDeviceBox || box instanceof WclapInstrumentBox) {
        const previous = previousGraph.findBox(box.address.uuid).unwrapOrNull()
        const unchanged = (previous instanceof WclapDeviceBox || previous instanceof WclapInstrumentBox)
            && previous.url.getValue() === box.url.getValue() && previous.clapId.getValue() === box.clapId.getValue()
        if (!unchanged) {throw new Error("WCLAP plugins can only be chosen in the studio, not from a project script")}
    }
}

export const commitScript = (room: Room, prepared: PreparedScript, buffer: ArrayBuffer, dryRun: boolean, maxEntityChanges: number = MaxEntityChanges): ScriptOutcome => {
    if (!Arrays.equals(room.boxGraph.checksum(), prepared.origin)) {throw new Error("The project changed while the script ran; nothing was committed")}
    const createdIds = prepared.updates.filter(task => task.type === "new").map(task => UUID.toString(task.uuid))
    const deletedIds = prepared.updates.filter(task => task.type === "delete").map(task => UUID.toString(task.uuid))
    if (createdIds.length + deletedIds.length > maxEntityChanges) {throw new Error("The script changes too many entities; split it into smaller batches")}
    const staged = ProjectSkeleton.decode(buffer)
    staged.boxGraph.beginTransaction()
    applyUpdateTasks(staged.boxGraph, prepared.updates)
    staged.boxGraph.endTransaction()
    staged.boxGraph.verifyPointers()
    staged.boxGraph.boxes().forEach(box => validateBox(box, room.boxGraph))
    if (!dryRun && prepared.updates.length > 0) {
        room.boxGraph.beginTransaction()
        applyUpdateTasks(room.boxGraph, prepared.updates)
        room.boxGraph.endTransaction()
        room.boxGraph.verifyPointers()
        if (graphRevision(room.boxGraph) !== graphRevision(staged.boxGraph)) {throw new Error("Script commit validation failed")}
    }
    return {status: dryRun ? "preview" : "committed", updateCount: prepared.updates.length, createdIds, deletedIds, value: prepared.value}
}

export const placeSampleCode = (sample: Sample, positionBeats: number, trackId: Optional<string>, label: Optional<string>, durationSeconds: Optional<number>): string =>
    `const p=await openDAW.getProject(); const sample=${JSON.stringify(sample)};
let unit, track;
${isDefined(trackId) ? `track=p.audioUnits.flatMap(u=>u.audioTracks).find(t=>t.uuid===${JSON.stringify(trackId)}); if(!track)throw Error("Audio track not found"); unit=p.audioUnits.find(u=>u.audioTracks.some(t=>t.uuid===track.uuid));` : `unit=p.addInstrumentUnit("Tape",{label:${JSON.stringify(label ?? sample.name)}}); track=unit.audioTracks[0];`}
const region=track.addRegion(sample,{position:Math.round(${positionBeats}*PPQN.Quarter),playback:"no-sync"${!isDefined(durationSeconds) ? "" : `,duration:${durationSeconds}`}});
return {sampleId:sample.uuid,audioUnitId:unit.uuid,trackId:track.uuid,regionId:region.uuid,positionBeats:region.position/PPQN.Quarter};`

export type NoteGroup = { readonly name: string, readonly notes: ReadonlyArray<readonly [number, number, number, number]> }
export const MaxPlacedNotes = 1500

export const placeNotesCode = (groups: ReadonlyArray<NoteGroup>, positionBeats: number): string =>
    `const p=await openDAW.getProject(); const groups=${JSON.stringify(groups)};
const bpm=p.bpm, at=Math.round(${positionBeats}*PPQN.Quarter), pulses=seconds=>Math.round(PPQN.secondsToPulses(seconds,bpm)), created=[];
for(const group of groups){const unit=p.addInstrumentUnit("Neon",{label:group.name}); const track=unit.noteTracks[0];
const length=Math.max(1,pulses(Math.max(...group.notes.map(note=>note[1]))));
const region=track.addRegion({position:at,duration:length,loopDuration:length,label:group.name});
region.addEvents(group.notes.map(([start,end,pitch,velocity])=>{const position=pulses(start); return {position,duration:Math.max(1,pulses(end)-position),pitch,velocity}}));
created.push({instrument:group.name,audioUnitId:unit.uuid,trackId:track.uuid,regionId:region.uuid,notes:group.notes.length});}
return {bpm,positionBeats:at/PPQN.Quarter,created};`
