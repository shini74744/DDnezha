import { ModelCronForm } from "@/types"

import { FetcherMethod, fetcher, prepareAction } from "./api"

export const prepareCron = (signal: AbortSignal, id?: number, manual = false) =>
    prepareAction("/api/v1/cron" + (id === undefined ? "" : "/" + id) + (manual ? "/manual" : ""), signal)

export const createCron = async (data: ModelCronForm, ticket = ""): Promise<number> => {
    return fetcher<number>(FetcherMethod.POST, "/api/v1/cron", data, undefined, { ticket })
}

export const updateCron = async (id: number, data: ModelCronForm, ticket = ""): Promise<void> => {
    return fetcher<void>(FetcherMethod.PATCH, `/api/v1/cron/${id}`, data, undefined, { ticket })
}

export const deleteCron = async (id: number[]): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, "/api/v1/batch-delete/cron", id)
}

export const runCron = async (id: number, ticket = ""): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, `/api/v1/cron/${id}/manual`, null, undefined, { ticket })
}

export interface CronPreview {
    timezone: string
    next: string[]
}
export const previewCron = (scheduler: string): Promise<CronPreview> =>
    fetcher<CronPreview>(FetcherMethod.POST, "/api/v1/cron/preview", { scheduler })
