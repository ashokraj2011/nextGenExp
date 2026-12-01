import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";

const scriptPath = path.resolve(process.cwd(), "scripts/install-custom-registry.mjs");

function runScript(args: string[], envOverrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== "NPM_CUSTOM_REGISTRY" && k !== "NPM_REGISTRY" && k !== "NPM_REGISTRY_TOKEN" && k !== "NPM_STRICT_SSL") {
      env[k] = v;
    }
  }
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    env,
  });
}

test("install-custom-registry supports --registry CLI flag with --dry-run and passthrough args", () => {
  const res = runScript([
    "--registry",
    "https://artifactory.corp.local/artifactory/api/npm/npm-virtual/",
    "--strict-ssl=false",
    "--dry-run",
    "--",
    "--prefer-offline",
  ]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout) as {
    dryRun: boolean;
    command: string;
    registry: string;
    mode: string;
    buildAfterInstall: boolean;
    authConfigured: boolean;
    omitLockfileRegistryResolved: boolean;
  };
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.mode, "install");
  assert.equal(parsed.registry, "https://artifactory.corp.local/artifactory/api/npm/npm-virtual/");
  assert.match(parsed.command, /--registry=https:\/\/artifactory\.corp\.local\/artifactory\/api\/npm\/npm-virtual\//);
  assert.match(parsed.command, /--strict-ssl=false/);
  assert.match(parsed.command, /--prefer-offline/);
  assert.equal(parsed.omitLockfileRegistryResolved, true);
  assert.equal(parsed.authConfigured, false);
});

test("install-custom-registry reads NPM_CUSTOM_REGISTRY and NPM_REGISTRY_TOKEN without leaking the token", () => {
  const secretToken = "super-secret-registry-token-987654";
  const res = runScript(["--ci", "--build", "--dry-run"], {
    NPM_CUSTOM_REGISTRY: "https://npm.internal.example/repo",
    NPM_REGISTRY_TOKEN: secretToken,
  });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!res.stdout.includes(secretToken), "Secret token must never be printed to stdout");
  assert.ok(!res.stderr.includes(secretToken), "Secret token must never be printed to stderr");
  const parsed = JSON.parse(res.stdout) as {
    mode: string;
    buildAfterInstall: boolean;
    authConfigured: boolean;
    registry: string;
  };
  assert.equal(parsed.mode, "ci");
  assert.equal(parsed.buildAfterInstall, true);
  assert.equal(parsed.authConfigured, true);
  assert.equal(parsed.registry, "https://npm.internal.example/repo");
});

test("install-custom-registry rejects missing or invalid registry URLs cleanly", () => {
  const missing = runScript(["--dry-run"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing custom registry URL/);

  const invalid = runScript(["--registry", "ftp://not-http.example", "--dry-run"]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /must start with http:\/\/ or https:\/\//);
});
