import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const origin = "https://127.0.0.1:18475";
test.use({ ignoreHTTPSErrors: true });

test("Live2D models, texture switching, and photo retain their original tools", async ({ page }) => {
    test.setTimeout(90000);
    const failures: string[] = [];
    const textures: string[] = [];
    const models: string[] = [];
    page.on("pageerror", error => failures.push(error.message));
    page.on("response", response => {
        const path = new URL(response.url()).pathname;
        if (!path.startsWith("/live2d_api/")) return;
        if (!response.ok()) failures.push(response.status() + " " + path);
        if (path.endsWith(".png")) textures.push(path);
        if (path.endsWith(".moc")) models.push(path);
    });

    // These two real test models share the same mesh and have distinct textures.
    // Exercise the production CDN loader without contacting a third-party server.
    const cdnPath = origin + "/live2d_api/";
    await page.route(cdnPath + "**", async route => {
        const key = new URL(route.request().url()).pathname.slice("/live2d_api/".length);
        if (key === "model_list.json") {
            return route.fulfill({ json: { models: ["tororo", ["hijiki", "hijiki-light"]], messages: ["Tororo", "Hijiki"] } });
        }
        const match = /^model\/(tororo|hijiki|hijiki-light)\/(index\.json|\w+\.pose\.json|mtn\/\w+\.mtn|moc\/\w+\.moc|moc\/\w+\.2048\/texture_00\.png)$/.exec(key);
        if (!match) return route.fulfill({ status: 404 });
        const [, variant, file] = match;
        const name = variant === "hijiki-light" ? "hijiki" : variant;
        const assets = (cat: string) => resolve("node_modules/live2d-widget-model-" + cat, "assets");
        if (file === "index.json") {
            const model = JSON.parse(readFileSync(resolve(assets(name), name + ".model.json"), "utf8"));
            if (variant === "hijiki-light") {
                model.textures = ["moc/tororo.2048/texture_00.png"];
            }
            return route.fulfill({ json: model });
        }
        const cat = file.startsWith("moc/tororo.2048/") ? "tororo" : name;
        return route.fulfill({ path: resolve(assets(cat), file) });
    });

    await page.goto(origin + "/native-test.html");
    await page.waitForFunction(() => typeof (window as any).setNativeConfig === "function");
    await page.evaluate(cdnPath => (window as any).setNativeConfig(["live2d"], { live2d: { cdnPath } }), cdnPath);
    const widget = page.locator("#waifu");
    await expect(widget).toHaveCSS("bottom", "0px", { timeout: 20000 });
    const waitTexture = (cat: string, texture: string) =>
        expect.poll(() => textures.at(-1), { timeout: 15000 }).toContain("/model/" + cat + "/moc/" + texture + ".2048/");
    const photo = async () => {
        await widget.hover({ force: true });
        const pending = page.waitForEvent("download");
        await page.locator("#waifu-tool-photo").click();
        const image = readFileSync(await (await pending).path());
        return page.evaluate(async data => {
            const img = new Image();
            img.src = "data:image/png;base64," + data;
            await img.decode();
            const ctx = document.createElement("canvas").getContext("2d")!;
            ctx.drawImage(img, 0, 0, 64, 64);
            const pixels = ctx.getImageData(0, 0, 64, 64).data;
            let visible = 0, brightness = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                if (pixels[i + 3] > 128) {
                    visible++;
                    brightness += pixels[i] + pixels[i + 1] + pixels[i + 2];
                }
            }
            return visible > 50 ? brightness / (3 * visible) : -1;
        }, image.toString("base64"));
    };

    await expect.poll(() => textures.length, { timeout: 15000 }).toBeGreaterThan(0);
    const light = textures[0].includes("/hijiki-light/");
    await waitTexture(light ? "hijiki-light" : "hijiki", light ? "tororo" : "hijiki");
    await expect.poll(photo, { timeout: 12000 }).toBeGreaterThan(0);
    const original = await photo();
    await page.screenshot({ path: test.info().outputPath("native-model.png") });
    await widget.hover({ force: true });
    await page.locator("#waifu-tool-switch-texture").click();
    await waitTexture(light ? "hijiki" : "hijiki-light", light ? "hijiki" : "tororo");
    await expect.poll(async () => {
        const changed = await photo();
        return changed > 0 && (light ? original - changed : changed - original) > 20;
    }, { timeout: 12000 }).toBe(true);
    await widget.hover({ force: true });
    await page.locator("#waifu-tool-switch-model").click();
    await waitTexture("tororo", "tororo");
    await expect.poll(photo, { timeout: 12000 }).toBeGreaterThan(0);
    expect(models.some(p => p.endsWith("/hijiki.moc"))).toBe(true);
    expect(models.at(-1)).toContain("/tororo.moc");
    expect(failures).toEqual([]);
    await page.evaluate(() => (window as any).setNativeConfig([]));
    await expect(widget).toHaveCount(0);
});
