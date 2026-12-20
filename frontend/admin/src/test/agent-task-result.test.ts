import { completeTaskResult, updateFeedback } from "@/lib/agent-task-result"
import { expect, test } from "vitest"

test("dispatch feedback requires exactly one result per selected server", () => {
    for (const result of [undefined, {}, { success: [7] }, { success: [7, 9] },
        { success: [7, 8], offline: [7] }, { offline: [7, 7, 8] }]) {
        expect(completeTaskResult(result, [7, 8])).toBe(false)
        expect(updateFeedback(result, [7, 8]).level).toBe("error")
    }
})

test("update feedback distinguishes dispatched, mixed, and failed requests", () => {
    expect(updateFeedback({ success: [8, 7] }, [7, 8]).level).toBe("success")
    expect(updateFeedback({ offline: [7, 8] }, [7, 8]).level).toBe("error")
    expect(updateFeedback({ failure: [7] }, [7]).level).toBe("error")
    const mixed = updateFeedback({ success: [7], offline: [8], failure: [9] }, [7, 8, 9])
    expect(mixed.level).toBe("warning")
    expect(mixed.description).toMatch(/已下发 #7.*发送失败 #9.*不可用 #8/)
})
