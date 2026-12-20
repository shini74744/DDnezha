import type { ModelServerTaskResponse } from "@/types"

// A server must occur in exactly one bucket before we can report its outcome.
export function completeTaskResult(
    result: ModelServerTaskResponse | null | undefined,
    targets: number[],
): result is ModelServerTaskResponse {
    if (!result || !targets.length) return false
    const pending = new Set(targets)
    for (const ids of [result.success, result.failure, result.offline]) {
        if (ids == null) continue
        if (!Array.isArray(ids) || !ids.every((id) => pending.delete(id))) return false
    }
    return pending.size === 0
}

export function updateFeedback(result: ModelServerTaskResponse | undefined, targets: number[]) {
    if (!completeTaskResult(result, targets)) {
        return { level: "error", title: "未能确认更新指令是否下发", description: "请检查节点状态后再试。" } as const
    }
    const description = [
        result.success?.length && "已下发 #" + result.success.join("、#"),
        result.failure?.length && "发送失败 #" + result.failure.join("、#"),
        result.offline?.length && "离线或不可用 #" + result.offline.join("、#"),
    ].filter(Boolean).join("。")
    if (!result.success?.length) return { level: "error", title: "更新指令未下发", description } as const
    if (result.failure?.length || result.offline?.length) {
        return { level: "warning", title: "更新指令仅下发到部分节点", description } as const
    }
    return { level: "success", title: "更新指令已下发，请稍后核对 Agent 版本", description } as const
}
