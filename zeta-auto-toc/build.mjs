// 확장 프로그램을 dist/ 에 만든다. --unit, --e2e 는 테스트용 결과물을 .test-build/ 에 따로 만든다.
import { build } from "esbuild";
import { cp, rm, readFile, writeFile } from "node:fs/promises";

const unit = process.argv.includes("--unit");
const e2e = process.argv.includes("--e2e");
const port = process.argv.find((a) => a.startsWith("--port="))?.slice(7); // 시험을 동시에 돌릴 때 가짜 AI 서버를 나눈다
if (unit) {
  await build({ entryPoints: ["test/unit.test.ts"], outfile: ".test-build/unit.test.mjs", bundle: true, platform: "node", format: "esm" });
} else {
  const out = e2e ? `.test-build/ext${port ? `-${port}` : ""}` : "dist";
  await rm(out, { recursive: true, force: true });
  await build({
    entryPoints: ["src/background.ts", "src/frame.ts", "src/page.ts", "src/panel.ts"],
    outdir: out, bundle: true, format: "iife", target: "chrome120", charset: "utf8",
    // 테스트에서만 가짜 AI 서버를 부른다. 실제 빌드에서는 빈 값이라 제미나이 공식 주소를 쓴다.
    define: { __API_BASE__: JSON.stringify(e2e ? `http://127.0.0.1:${port ?? 8799}` : "") },
  });
  await cp("public", out, { recursive: true });
  if (e2e) {
    const file = `${out}/manifest.json`;
    const m = JSON.parse(await readFile(file, "utf8"));
    m.host_permissions.push("http://127.0.0.1/*");
    await writeFile(file, JSON.stringify(m));
  }
  console.log(`완료: ${out}`);
}
