import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { createApp } from "../casework/server.js";
import { session } from "./browser-profile.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
function initialPaths(manifest) {
  const byPath = new Map(manifest.chunks.map((row) => [row.path, row]));
  const seen = new Set();
  const follow = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    const row = byPath.get(path);
    if (row) row.imports.forEach(follow);
  };
  follow(manifest.entry);
  return [...seen];
}
async function start(mode) {
  const server = createApp(resolve("dist", mode));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, url: "http://127.0.0.1:" + server.address().port };
}
async function api(page, path, options) {
  return page.evaluate(
    async ([path, options]) => {
      const response = await fetch("/api/" + path, options);
      return { status: response.status, data: await response.json() };
    },
    [path, options],
  );
}
async function workflow(browser, mode) {
  const { server, url } = await start(mode),
    clients = [];
  try {
    for (const mobile of [true, false, false]) clients.push(await session(browser, mobile));
    const [fieldDesk, county, rescue] = clients;
    let caseId;
    await fieldDesk.step(
      "线索采集工作台冷开",
      async (page) => {
        await page.goto(url + "/field");
        await page.getByRole("heading", { name: "巡护线索", exact: true }).waitFor();
        await page.locator("[data-revision='0']").waitFor();
      },
      { navigation: true },
    );
    await fieldDesk.step("线索确认已提交但回执丢失", async (page) => {
      await page.getByLabel("线索来源").fill("合成巡护");
      await page.getByLabel("虚构风险点").fill("M-A");
      await page.getByLabel("发现时点").fill("490");
      await page.getByLabel("线索说明").fill("合成步道边界发现重复踩踏痕迹");
      await page.getByLabel("首条证据名称").fill("巡护摘要");
      await page.getByLabel("证据摘要").fill("本地合成证据，不含实地坐标");
      await page.route(
        "**/api/action",
        async (route) => {
          const response = await route.fetch();
          assert.equal(response.status(), 201);
          await route.abort("connectionreset");
        },
        { times: 1 },
      );
      await button(page, "登记线索").click();
      await button(page, "重试原操作").waitFor();
      const accepted = page.waitForResponse((response) => response.url().endsWith("/api/action"));
      await button(page, "重试原操作").click();
      assert.equal((await accepted).status(), 200);
      await page.getByRole("table", { name: "待处理治理线索" }).waitFor();
    });
    const list = await api(fieldDesk.page, "cases");
    caseId = list.data.cases[0].id;
    assert.equal(caseId, "C0001");
    await county.step(
      "属地执法结论引用本案证据",
      async (page) => {
        await page.goto(url + "/county");
        await button(page, "办理 " + caseId).click();
        await page.getByLabel("结论说明").fill("已核对合成现场材料");
        await page
          .getByLabel("证据名称", { exact: true })
          .check()
          .catch(async () => page.locator('input[name="evidenceIds"]').first().check());
        await button(page, "确认调查").click();
        await page.getByText("已确认 · 第 2 版").waitFor();
        const result = await api(page, "case?id=" + caseId);
        assert.equal(result.data.stage, "dual");
        await button(page, "办理 " + caseId).click();
        await page.getByLabel("行政处理金额").fill("800");
        await button(page, "核定行政处理").click();
        await page.getByText("已确认 · 第 3 版").waitFor();
      },
      { navigation: true },
    );
    await rescue.step(
      "救援岗位独立核算费用",
      async (page) => {
        await page.goto(url + "/rescue");
        await button(page, "核算 " + caseId).click();
        await page.getByLabel("合成救援行动编号").fill("RES-DEMO-77");
        await page.getByLabel("救援时长（分钟）").fill("125");
        await page.getByLabel("核定费用").fill("9200");
        await button(page, "确认救援核算").click();
        await page.getByText("已确认 · 第 4 版").waitFor();
      },
      { navigation: true },
    );
    await clients[2].step("监督复查并正式闭环", async (page) => {
      await page.goto(url + "/oversight");
      await button(page, "发出整改要求").click();
      await page.getByText("已确认 · 第 5 版").waitFor();
      const recommended = await api(page, "case?id=" + caseId);
      assert.equal(recommended.data.stage, "remedy", JSON.stringify(recommended));
      await page.goto(url + "/county");
      const resumed = await api(page, "case?id=" + caseId);
      assert.equal(resumed.data.stage, "remedy", JSON.stringify(resumed));
      const currentCases = await api(page, "cases");
      assert.equal(currentCases.data.cases[0].stage, "remedy", JSON.stringify(currentCases));
      await button(page, "刷新联办案卷").click();
      await page.locator('[data-revision="5"]').waitFor();
      assert.match(await page.locator("tr").filter({ hasText: caseId }).innerText(), /整改跟踪/);
      await button(page, "办理 " + caseId).click();
      await page.getByLabel("完成比例").fill("60");
      await page.getByLabel("进度说明").fill("合成警示与巡护整改进行中");
      await button(page, "登记整改进度").click();
      await page.getByText("已确认 · 第 6 版").waitFor();
      await button(page, "办理 " + caseId).click();
      await page.getByLabel("完成比例").fill("100");
      await page.getByLabel("进度说明").fill("合成风险点警示已完成");
      await button(page, "登记整改进度").click();
      await page.getByText("已确认 · 第 7 版").waitFor();
      await page.goto(url + "/oversight");
      await page.getByLabel("复查结论").fill("合成现场已复核");
      await page.getByLabel("确认整改通过").check();
      await button(page, "复查整改").click();
      await page.getByText("已确认 · 第 8 版").waitFor();
      await button(page, "确认闭环").click();
      await page.getByText("已确认 · 第 9 版").waitFor();
    });
    await fieldDesk.step("案卷页面冷开", async (page) => {
      await page.goto(url + "/case?id=" + caseId);
      await page.getByRole("heading", { name: caseId + " · 已闭环" }).waitFor();
      assert.equal(await page.getByText("本地合成证据，不含实地坐标").count(), 0);
    }, true);
    await fieldDesk.step("访客端按需读取调查证据", async (page) => {
      await button(page, "按需查阅证据摘要").click();
      await button(page, "展开 巡护摘要").click();
      await page.getByText("本地合成证据，不含实地坐标").waitFor();
    });
    await clients[2].step("运营首页按需读取趋势与原据", async (page) => {
      await page.goto(url + "/");
      await page.getByRole("heading", { name: "运营总览" }).waitFor();
      assert.equal(await page.locator("canvas").count(), 0);
      await button(page, "查看办理趋势").click();
      await page.locator("canvas").waitFor();
      await button(page, "展开批次原据").click();
      await page.getByRole("table", { name: "冻结范围内的办理事件" }).waitFor();
      const response = page.waitForEvent("download");
      await page.getByRole("link", { name: "下载当班 CSV" }).click();
      const download = await response;
      assert.ok(download.suggestedFilename().endsWith(".csv"));
    });
    const summary = (await api(rescue.page, "dashboard")).data;
    assert.equal(summary.total, 1);
    assert.equal(summary.dual.administrative, 800);
    assert.equal(summary.dual.rescue, 9200);
    assert.equal(summary.byStage.find((row) => row.id === "closed").count, 1);
    const profiles = await Promise.all(clients.map((item) => item.finish()));
    for (const profile of profiles) {
      assert.deepEqual(profile.errors, []);
      assert.ok(profile.steps.every((row) => !row.overflow));
    }
    return {
      summary,
      profiles,
      case: await api(rescue.page, "case?id=" + caseId),
    };
  } finally {
    await Promise.all(clients.map((item) => item.close()));
    await new Promise((done) => server.close(done));
  }
}
async function seedAction(base, payload, key = crypto.randomUUID()) {
  const response = await fetch(base + "/api/action", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Operation-Id": key },
    body: JSON.stringify(payload),
  });
  return { status: response.status, data: await response.json() };
}
async function seedRevocationCase(url) {
  const post = (payload) => seedAction(url, payload);
  const created = await post({
    action: "observe",
    actor: "ranger",
    revision: 0,
    minute: 490,
    source: "合成巡护",
    point: "M-A",
    observed: 480,
    summary: "行政复核演练线索",
    evidence: { name: "巡护摘要", kind: "field-note", body: "本地合成证据，不含实地坐标" },
  });
  const id = created.data.id;
  await post({
    action: "assess",
    actor: "county",
    id,
    revision: 1,
    minute: 491,
    outcome: "substantiated",
    summary: "调查属实，双项责任分岗核定",
    evidenceIds: ["E0001"],
  });
  await post({
    action: "fine",
    actor: "county",
    id,
    revision: 2,
    minute: 492,
    amount: 800,
    reference: "SYN-RULE-1",
  });
  await post({
    action: "cost",
    actor: "rescue",
    id,
    revision: 3,
    minute: 493,
    amount: 9200,
    operationId: "RES-REVOKE-1",
    minutes: 70,
  });
  await post({
    action: "collectFine",
    actor: "county",
    id,
    revision: 4,
    minute: 494,
    amount: 300,
    reference: "FINE-OLD-1",
  });
  await post({
    action: "collectFine",
    actor: "county",
    id,
    revision: 5,
    minute: 495,
    amount: 200,
    reference: "FINE-OLD-2",
  });
  return id;
}
async function revocationFlow(browser, mode) {
  const { server, url } = await start(mode);
  const clients = [];
  try {
    const county = await session(browser, true);
    const rescue = await session(browser, false);
    const oversight = await session(browser, false);
    clients.push(county, rescue, oversight);
    const id = await seedRevocationCase(url);

    await county.step(
      "撤销前行政岗首屏只取可办状态",
      async (page) => {
        await page.goto(url + "/county");
        await page.getByRole("table", { name: "联办案卷" }).waitFor();
        const cases = await api(page, "cases");
        const brief = cases.data.cases.find((row) => row.id === id);
        assert.equal(brief.fine.status, "issued");
        assert.equal(Array.isArray(brief.fine.receipts), false);
        assert.equal("basis" in brief.fine, false);
        assert.equal(brief.fine.receiptCount, 2);
      },
      { navigation: true },
    );

    await county.step("打开历史决定后才请求完整案卷", async (page) => {
      await button(page, "办理 " + id).click();
      await page.getByRole("button", { name: "撤销行政处理" }).waitFor();
      const detail = await api(page, "case?id=" + id);
      assert.equal(detail.data.fine.receipts.length, 2);
      const responses = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .map((row) => new URL(row.name).pathname)
          .filter((path) => path.startsWith("/api/")),
      );
      assert.ok(responses.includes("/api/case"));
    });

    await county.step("移动慢网小屏提交行政复核撤销", async (page) => {
      await page.getByLabel("行政复核决定编号").fill("REV-BROWSER-1");
      await page.getByLabel("撤销依据").fill("行政复核决定撤销原行政处理，调查结论与救援费用继续有效");
      await button(page, "撤销行政处理").click();
      await page.getByText("已确认 · 第 7 版").waitFor();
      const record = await api(page, "case?id=" + id);
      assert.equal(record.data.fine.status, "revoked");
      assert.equal(record.data.stage, "dual");
      assert.equal(record.data.rescue.status, "assessed");
    });

    await county.step("旧页不能继续记行政回款且款项逐笔核清", async (page) => {
      await button(page, "办理 " + id).click();
      await page.getByRole("button", { name: "核清 FINE-OLD-1" }).waitFor();
      assert.equal(await page.getByRole("button", { name: /登记行政处理到账/ }).count(), 0);
      await page.getByText("行政回款入口已关闭").waitFor();
      await button(page, "核清 FINE-OLD-1").click();
      await page.getByText("已确认 · 第 8 版").waitFor();
      await button(page, "办理 " + id).click();
      const secondForm = page.locator("form").filter({ hasText: "核清 FINE-OLD-2" });
      await secondForm.waitFor();
      await secondForm.getByLabel("最终处理方式").selectOption("retained");
      await secondForm.getByLabel("处理说明").fill("第二笔依规留存移交");
      await button(page, "核清 FINE-OLD-2").click();
      await page.getByText("已确认 · 第 9 版").waitFor();
      const record = await api(page, "case?id=" + id);
      assert.ok(record.data.fine.receipts.every((row) => row.settlement));
      assert.deepEqual(
        record.data.fine.receipts.map((row) => row.settlement.outcome),
        ["refunded", "retained"],
      );
    });

    await rescue.step("救援岗同案号仍可完成一笔新到账", async (page) => {
      await page.goto(url + "/rescue");
      await page.getByRole("table", { name: "待核算案卷" }).waitFor();
      await button(page, "核算 " + id).click();
      await page.getByLabel("到账凭据").fill("PAY-RESCUE-NEW-1");
      await page.getByLabel("到账金额").fill("1500");
      await button(page, "登记救援费用到账").click();
      await page.getByText("已确认 · 第 10 版").waitFor();
      const record = await api(page, "case?id=" + id);
      assert.equal(record.data.rescue.receipts.at(-1).reference, "PAY-RESCUE-NEW-1");
      assert.equal(record.data.fine.status, "revoked");
    }, true);

    await oversight.step("监督岗识别退出项有效项并完成整改闭环", async (page) => {
      await page.goto(url + "/oversight");
      await page.getByText("行政处理：已撤销（已退出追偿，原核定不再继续）").waitFor();
      await page.getByText("救援费用：有效（仍可独立登记费用与到账）").waitFor();
      await button(page, "发出整改要求").click();
      await page.getByText("已确认 · 第 11 版").waitFor();
      await page.goto(url + "/county");
      await button(page, "办理 " + id).click();
      await page.getByLabel("完成比例").fill("100");
      await page.getByLabel("进度说明").fill("合成风险点整改已完成");
      await button(page, "登记整改进度").click();
      await page.getByText("已确认 · 第 12 版").waitFor();
      await page.goto(url + "/oversight");
      await page.getByLabel("复查结论").fill("整改与撤销款项均已复核");
      await page.getByLabel("确认整改通过").check();
      await button(page, "复查整改").click();
      await page.getByText("已确认 · 第 13 版").waitFor();
      await button(page, "确认闭环").click();
      await page.getByText("已确认 · 第 14 版").waitFor();
    }, true);

    await oversight.step("撤销后发布的冻结报告可回读撤销状态", async (page) => {
      await page.goto(url + "/oversight");
      await page.getByLabel("发布批次名").fill("revoke-shift-1");
      await button(page, "冻结当班核对").click();
      await page.getByText("已确认 · 第 15 版").waitFor();
      const frozen = await api(page, "freeze?name=revoke-shift-1");
      const row = frozen.data.records.find((item) => item.id === id);
      assert.equal(row.fine.status, "revoked");
      assert.equal(row.fine.revocation.reviewReference, "REV-BROWSER-1");
      assert.equal(row.rescue.amount, 9200);
    });

    const profiles = await Promise.all(clients.map((item) => item.finish()));
    for (const profile of profiles) {
      assert.deepEqual(profile.errors, []);
      assert.ok(profile.steps.every((row) => !row.overflow));
    }
    const first = profiles[0].steps[0];
    return {
      id,
      profiles,
      firstScreenScripts: first.scripts.bytes,
      firstScreenApi: first.api.rows.map((row) => row.path),
      caseRecord: (await api(oversight.page, "case?id=" + id)).data,
    };
  } finally {
    await Promise.all(clients.map((item) => item.close()));
    await new Promise((done) => server.close(done));
  }
}
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  const manifest = JSON.parse(await readFile("dist/split/manifest.json", "utf8"));
  const split = await workflow(browser, "split"),
    single = await workflow(browser, "single");
  assert.deepEqual(split.summary, single.summary);
  assert.deepEqual(split.case.data, single.case.data);
  const first = split.profiles[0].steps[0],
    bytes = first.scripts.bytes,
    full = single.profiles[0].steps[0].scripts.bytes;
  assert.ok(bytes < full * 0.72);
  const files = new Set(
    manifest.chunks
      .filter((row) => first.scripts.rows.some((item) => item.path === row.path))
      .flatMap((row) => row.modules),
  );
  for (const file of [
    "portal/county.js",
    "portal/rescue.js",
    "portal/oversight.js",
    "portal/chart.js",
    "portal/case-detail.js",
  ])
    assert.equal(files.has(file), false);
  assert.ok(
    split.profiles[0].steps.some((step) =>
      step.api.rows.some((row) => row.path === "/api/evidence-body"),
    ),
  );
  const revocationSplit = await revocationFlow(browser, "split"),
    revocationSingle = await revocationFlow(browser, "single");
  assert.deepEqual(revocationSplit.caseRecord, revocationSingle.caseRecord);
  const firstScreenLimit = 17 * 1024;
  assert.ok(
    revocationSplit.firstScreenScripts <= firstScreenLimit,
    "行政岗首屏脚本 " + revocationSplit.firstScreenScripts + " 字节超过 17 KiB",
  );
  const firstScreenPaths = [...new Set(revocationSplit.firstScreenApi)].sort();
  assert.deepEqual(firstScreenPaths, ["/api/cases", "/api/departments"]);
  const firstScreenModules = new Set(
    manifest.chunks
      .filter((row) => initialPaths(manifest).includes(row.path))
      .flatMap((row) => row.modules),
  );
  assert.equal(firstScreenModules.has("portal/county-revoke.js"), false);
  assert.ok(manifest.chunks.some((row) => row.modules.includes("portal/county-revoke.js")));
  console.log(
    JSON.stringify(
      {
        chromium: browser.version(),
        firstScreen: { split: bytes, single: full },
        countyRevocationFirstScreen: {
          split: revocationSplit.firstScreenScripts,
          single: revocationSingle.firstScreenScripts,
          limit: firstScreenLimit,
        },
        split: split.profiles,
        single: single.profiles,
        revocationSplit: revocationSplit.profiles,
        revocationSingle: revocationSingle.profiles,
        summary: split.summary,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
