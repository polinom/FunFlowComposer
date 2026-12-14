// Public build-time deployment configuration. Never put credentials here.
declare const __OPENDAW_ASSET_ROOT__: string | null

export namespace AssetLocation {
    export const root: string | null = typeof __OPENDAW_ASSET_ROOT__ === "undefined"
        ? null : __OPENDAW_ASSET_ROOT__

    export const url = (path: string, upstream: string): string =>
        root === null ? upstream : `${root}/${path.replace(/^\/+/, "")}`

    // Our public read-only CDN must not receive upstream shared credentials.
    export const headers = (upstream: RequestInit): RequestInit => root === null ? upstream : {}

    export const resolve = (source: string): string => {
        const upstream = "https://assets.opendaw.studio/"
        if (source.startsWith(upstream)) {return url(source.slice(upstream.length), source)}
        return source
    }
}
