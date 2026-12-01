#!/usr/bin/env node
/**
 * Cross-platform npm install / ci helper using a custom npm registry
 * (e.g. Artifactory, Nexus, GitHub Packages, Azure Artifacts, Verdaccio).
 *
 * Keeps package-lock.json registry-independent via `omit-lockfile-registry-resolved=true`
 * and passes optional auth tokens strictly through ephemeral process environment variables.
 */
import { spawnSync } from "node:child_process";

const USAGE = `Usage:
  npm run install:registry -- --registry <url> [options] [-- <extra npm args>]
  NPM_CUSTOM_REGISTRY=<url> npm run install:registry [-- --ci --build]

Options:
  --registry <url>     Custom npm registry URL (or set NPM_CUSTOM_REGISTRY / NPM_REGISTRY in env or .env)
  --ci                 Use \`npm ci\` instead of \`npm install\`
  --build              Run \`npm run build:sfield\` after installing packages
  --token <token>      Optional bearer auth token (or set NPM_REGISTRY_TOKEN; never written to disk)
  --strict-ssl=<bool>  Set npm strict-ssl (or set NPM_STRICT_SSL=false for self-signed corporate CAs)
  --dry-run            Validate arguments and print the resolved command without executing npm
  -h, --help           Show this help message

Examples:
  npm run install:registry -- --registry https://artifactory.corp.local/artifactory/api/npm/npm-virtual/
  NPM_CUSTOM_REGISTRY=https://npm.internal.example/ npm run bootstrap:registry
`;

function parseArgs(argv) {
  let registry = "";
  let useCi = false;
  let runBuild = false;
  let token = "";
  let strictSsl = undefined;
  let dryRun = false;
  let help = false;
  const passthrough = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      passthrough.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--ci") {
      useCi = true;
    } else if (arg === "--build" || arg === "--bootstrap") {
      runBuild = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--registry") {
      registry = argv[++i] ?? "";
    } else if (arg.startsWith("--registry=")) {
      registry = arg.slice("--registry=".length);
    } else if (arg === "--token") {
      token = argv[++i] ?? "";
    } else if (arg.startsWith("--token=")) {
      token = arg.slice("--token=".length);
    } else if (arg === "--strict-ssl") {
      strictSsl = argv[++i];
    } else if (arg.startsWith("--strict-ssl=")) {
      strictSsl = arg.slice("--strict-ssl=".length);
    } else if (!registry && /^https?:\/\//i.test(arg)) {
      registry = arg;
    } else {
      passthrough.push(arg);
    }
  }

  return { registry, useCi, runBuild, token, strictSsl, dryRun, help, passthrough };
}

function validateRegistryUrl(raw) {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error:
        "Missing custom registry URL. Pass --registry <url> or set NPM_CUSTOM_REGISTRY (in your shell or .env).",
    };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid registry URL: "${trimmed}"` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `Registry URL must start with http:// or https:// (got "${parsed.protocol}")`,
    };
  }
  // Ensure trailing slash consistency for authToken config key
  const normalized = parsed.toString();
  const authPath = `//${parsed.host}${parsed.pathname.endsWith("/") ? parsed.pathname : `${parsed.pathname}/`}`;
  return { ok: true, normalized, authPath };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    process.exit(0);
  }

  const rawRegistry =
    opts.registry ||
    process.env.NPM_CUSTOM_REGISTRY ||
    process.env.NPM_REGISTRY ||
    "";

  const validated = validateRegistryUrl(rawRegistry);
  if (!validated.ok) {
    console.error(`Error: ${validated.error}\n\n${USAGE}`);
    process.exit(1);
  }

  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const subcommand = opts.useCi ? "ci" : "install";
  const npmArgs = [subcommand, `--registry=${validated.normalized}`];

  const strictSslVal = opts.strictSsl ?? process.env.NPM_STRICT_SSL;
  if (strictSslVal === "false" || strictSslVal === "0") {
    npmArgs.push("--strict-ssl=false");
  } else if (strictSslVal === "true" || strictSslVal === "1") {
    npmArgs.push("--strict-ssl=true");
  }

  if (opts.passthrough.length > 0) {
    npmArgs.push(...opts.passthrough);
  }

  const env = {
    ...process.env,
    npm_config_registry: validated.normalized,
    npm_config_omit_lockfile_registry_resolved: "true",
  };

  const authToken = (opts.token || process.env.NPM_REGISTRY_TOKEN || "").trim();
  const authEnvKey = `npm_config_${validated.authPath}:_authToken`;
  if (authToken) {
    env[authEnvKey] = authToken;
  }

  const commandPreview = `${npmCmd} ${npmArgs.join(" ")}`;
  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          command: commandPreview,
          registry: validated.normalized,
          mode: subcommand,
          buildAfterInstall: opts.runBuild,
          authConfigured: Boolean(authToken),
          omitLockfileRegistryResolved: true,
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }

  console.log(`Installing dependencies from custom registry: ${validated.normalized}`);
  if (authToken) {
    console.log(`Using ephemeral auth token for ${validated.authPath} (not written to .npmrc)`);
  }

  const installRes = spawnSync(npmCmd, npmArgs, {
    stdio: "inherit",
    env,
  });
  if (installRes.error) {
    console.error(`Failed to run ${npmCmd}:`, installRes.error.message);
    process.exit(1);
  }
  if (installRes.status !== 0) {
    process.exit(installRes.status ?? 1);
  }

  if (opts.runBuild) {
    console.log("Building vendored @sfield workspaces (npm run build:sfield)...");
    const buildRes = spawnSync(npmCmd, ["run", "build:sfield"], {
      stdio: "inherit",
      env,
    });
    if (buildRes.error) {
      console.error("Failed to run build:sfield:", buildRes.error.message);
      process.exit(1);
    }
    if (buildRes.status !== 0) {
      process.exit(buildRes.status ?? 1);
    }
  }
}

main();
