// Older configurations omit the timeout. Keep the setting on each media
// entry so the same URL can have different budgets on different devices.
export const maxBackgroundTimeout = 3600;
export const isMediaList = (key: string) =>
    ["desktopMedia", "mobileMedia", "chinaMedia", "regionMobileMedia"].includes(key);

export function mediaSample(key: string, item: unknown, sample: unknown) {
    if (!isMediaList(key) || !item || typeof item !== "object" || !("timeoutSeconds" in item)) return sample;
    const seconds = item.timeoutSeconds;
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 0 || seconds > maxBackgroundTimeout)
        throw Error("背景加载超时须为 0～3600 的整数，0 表示不限时");
    return { ...sample as object, timeoutSeconds: 0 };
}
