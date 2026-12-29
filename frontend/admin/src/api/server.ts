import {
    ModelBatchMoveServerForm,
    ModelBatchMoveServerResult,
    ModelServer,
    ModelServerConfigForm,
    ModelServerForm,
    ModelServerTaskResponse,
} from "@/types"

import { FetcherMethod, fetcher } from "./api"

export const updateServer = async (id: number, data: ModelServerForm): Promise<void> => {
    return fetcher<void>(FetcherMethod.PATCH, `/api/v1/server/${id}`, data)
}

export interface ServerDeleteResult {
    deleted: number[]
    cleanup: {
        id: number
        status: "queued" | "started" | "offline" | "failed" | "unsupported"
        message: string
    }[]
}

export const deleteServer = async (id: number[]): Promise<ServerDeleteResult> => {
    return fetcher<ServerDeleteResult>(FetcherMethod.POST, "/api/v1/batch-delete/server", id)
}

export const batchUpdateServerVisibility = async (data: {
    ids: number[]
    hide_for_guest?: boolean
    hide_for_display?: boolean
    connectivity_disabled?: boolean
    connectivity_local_only?: boolean
    bgp_disabled?: boolean
    return_route_disabled?: boolean
    streaming_disabled?: boolean
}): Promise<{ updated: number }> => {
    return fetcher(FetcherMethod.POST, "/api/v1/batch-visibility/server", data)
}

// batchMoveServer kicks off one ServerTransfer per id and returns a per-id
// result. The dashboard previously returned void from this endpoint; the new
// response shape carries the transfer ID for callers that want to subscribe
// to /ws/transfer for state changes, plus structured non-pending statuses
// (permission_denied, already_transferring, server_not_found, same_owner)
// that the UI can render without parsing prose error messages.
export const batchMoveServer = async (
    data: ModelBatchMoveServerForm,
): Promise<ModelBatchMoveServerResult[]> => {
    return fetcher<ModelBatchMoveServerResult[]>(
        FetcherMethod.POST,
        "/api/v1/batch-move/server",
        data,
    )
}

export const forceUpdateServer = async (id: number[]): Promise<ModelServerTaskResponse> => {
    return fetcher<ModelServerTaskResponse>(FetcherMethod.POST, "/api/v1/force-update/server", id)
}

export const getServers = async (): Promise<ModelServer[]> => {
    return fetcher<ModelServer[]>(FetcherMethod.GET, "/api/v1/server", null)
}

export const updateServerOrder = async (serverIds: number[]): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, "/api/v1/server/order", {
        server_ids: serverIds,
    })
}

export interface ServerIDReassignResult {
    mapping: Record<string, number>
    restarting: boolean
    tsdb_snapshot?: string
}

export const reassignServerIDs = async (serverIds: number[]): Promise<ServerIDReassignResult> => {
    return fetcher<ServerIDReassignResult>(FetcherMethod.POST, "/api/v1/server/reassign-ids", {
        server_ids: serverIds,
    })
}

export const getHomeNetwork = (id: number): Promise<{interfaces: string[]}> => fetcher(FetcherMethod.GET, "/api/v1/server/" + id + "/home-network", null)
export const setHomeNetwork = (id: number, interfaces: string[]): Promise<{interfaces: string[]}> => fetcher(FetcherMethod.PUT, "/api/v1/server/" + id + "/home-network", {interfaces})

export const getServerConfig = async (id: number): Promise<string | undefined> => {
    return fetcher<string | undefined>(FetcherMethod.GET, `/api/v1/server/config/${id}`, null)
}

export const setServerConfig = async (
    data: ModelServerConfigForm,
): Promise<ModelServerTaskResponse> => {
    return fetcher<ModelServerTaskResponse>(FetcherMethod.POST, `/api/v1/server/config`, data)
}

export type ConfigReminders = {
    notices: Record<string, string>
    issues: Record<string, string[]>
}
export const getNICChangeReminders = async (): Promise<ConfigReminders | Record<string, string>> =>
    fetcher(FetcherMethod.GET, "/api/v1/server/nic-change-reminders?include_issues=1", null)

export const acknowledgeNICChange = async (id: number, eventID: string): Promise<boolean> =>
    fetcher(FetcherMethod.POST, "/api/v1/server/" + id + "/nic-change-read", { event_id: eventID })
