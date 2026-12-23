import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const deployScript = fileURLToPath(new URL('../deploy/deploy.sh', import.meta.url));
const dockerfile = fileURLToPath(new URL('../docker/Dockerfile', import.meta.url));

test('KI-Compose erhält vorhandenen Auth-Issuer und externe Auth-Adresse', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flipbase-ai-compose-'));
  try {
    const base = join(directory, 'compose.yml');
    const environment = join(directory, '.env');
    const overlay = fileURLToPath(
      new URL('../deploy/docker-compose.ai-connections.yml', import.meta.url),
    );
    await writeFile(
      base,
      'services:\n  auth:\n    image: supabase/gotrue:v2.189.0\n    environment:\n      API_EXTERNAL_URL: ${API_EXTERNAL_URL}\n      GOTRUE_JWT_ISSUER: ${API_EXTERNAL_URL}\n',
    );
    await writeFile(
      environment,
      'API_EXTERNAL_URL=https://api.flipbase.de/auth/v1\nPOSTGRES_DB=postgres\n',
    );
    const configuration = JSON.parse(
      execFileSync(
        'docker',
        [
          'compose',
          '--env-file',
          environment,
          '-f',
          base,
          '-f',
          overlay,
          'config',
          '--format',
          'json',
        ],
        { encoding: 'utf8' },
      ),
    );
    const settings = configuration.services.auth.environment;
    assert.equal(settings.API_EXTERNAL_URL, 'https://api.flipbase.de/auth/v1');
    assert.equal(settings.GOTRUE_JWT_ISSUER, 'https://api.flipbase.de/auth/v1');
    assert.equal(settings.GOTRUE_OAUTH_SERVER_ENABLED, 'true');
    assert.equal(settings.GOTRUE_OAUTH_SERVER_AUTHORIZATION_PATH, '/auth/ai-connection');
    assert.equal(settings.GOTRUE_OAUTH_SERVER_ALLOW_DYNAMIC_REGISTRATION, 'true');
    assert.equal(settings.GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED, 'true');
    assert.equal(
      settings.GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI,
      'pg-functions://postgres/public/ai_connection_access_token_hook',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const marketplaceRolloutScript = fileURLToPath(
  new URL('../deploy/marketplace-rollout.py', import.meta.url),
);
const marketplaceDeployScript = fileURLToPath(
  new URL('../deploy/marketplace-deploy.py', import.meta.url),
);
const marketplaceRolloutOptions = {
  skip: process.platform !== 'linux' ? 'Das Serverskript benötigt Linux mit fcntl.' : false,
};

function runMarketplaceRolloutPython(source) {
  const python = process.env.FLIPBASE_PYTHON ?? 'python3';
  const harness = String.raw`
import contextlib
import copy
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest import mock

unexpected_processes = []

def reject_process(*args, **kwargs):
    unexpected_processes.append(args)
    raise AssertionError("Die Fixture darf keine externen Prozesse starten.")

# Auch ein versehentlich neuer Aufruf umgeht den Docker-Mock nicht.
mock.patch("subprocess.run", side_effect=reject_process).start()
mock.patch("subprocess.Popen", side_effect=reject_process).start()
mock.patch("os.system", side_effect=reject_process).start()
mock.patch("os.popen", side_effect=reject_process).start()

spec = importlib.util.spec_from_file_location("marketplace_rollout", sys.argv[1])
rollout = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = rollout
spec.loader.exec_module(rollout)
entry_spec = importlib.util.spec_from_file_location("marketplace_deploy", sys.argv[2])
entry = importlib.util.module_from_spec(entry_spec)
entry_spec.loader.exec_module(entry)
real_rollout_lock = rollout.rollout_lock

SECRET = "fixture-private-service-key-must-never-be-printed"
WORKER = "ghcr.io/grischatdev/flipbase-marketplace-worker@sha256:08025a4e1155996cfb5295be312a749843adbe09f630944ee4bfef34c962be18"
BROKER = "ghcr.io/grischatdev/flipbase-chromium-broker@sha256:c59169e0cc01c664bf02a05df140e3ceb94bed1db0e651968bcbf012a3d92dd0"
SESSION = "ghcr.io/grischatdev/flipbase-chromium-session@sha256:6292dee02bc7c8d6e1e29c34c654cbc0c9b6d33d7b582f8e72b5314bf226960c"

def compose_fixture():
    return {
        "name": "flipbase-chromium-pilot",
        "services": {
            "marketplace-worker": {
                "image": "ghcr.io/grischatdev/flipbase-marketplace-worker@sha256:" + "1" * 64,
                "container_name": "flipbase-marketplace-worker",
                "init": True,
                "user": "1000:1000",
                "restart": "unless-stopped",
                "read_only": True,
                "stop_grace_period": "13m",
                "environment": {
                    "MARKETPLACE_CHROMIUM_IMAGE": "ghcr.io/grischatdev/flipbase-chromium-session@sha256:" + "2" * 64,
                    "MARKETPLACE_BROWSER_PROVIDER": "chromium",
                    "MARKETPLACE_CHROMIUM_PILOT_ENABLED": "1",
                    "MARKETPLACE_CHROMIUM_WRITES_ENABLED": "1",
                    "MARKETPLACE_LISTING_PUBLISH_ENABLED": "1",
                    "SUPABASE_SERVICE_ROLE_KEY": SECRET,
                    "EXTRA_VALUE": "leading space # dollar $ and newline\nstay unchanged",
                },
                "volumes": [
                    {"type": "bind", "source": "/opt/flipbase-marketplace/chromium-worker", "target": "/var/lib/flipbase-marketplace"},
                    {"type": "bind", "source": "/opt/flipbase-marketplace/chromium-broker-token", "target": "/run/secrets/chromium-broker-token", "read_only": True},
                ],
                "networks": {"supabase_default": {}, "chromium-control": {}},
                "cap_drop": ["ALL"],
                "security_opt": ["no-new-privileges:true"],
                "labels": {"fixture.retained": "yes"},
            },
            "chromium-host-broker": {
                "image": "ghcr.io/grischatdev/flipbase-chromium-broker@sha256:" + "3" * 64,
                "init": True,
                "user": "1000:1000",
                "restart": "unless-stopped",
                "read_only": True,
                "stop_grace_period": "3m",
                "environment": {
                    "MARKETPLACE_CHROMIUM_IMAGE": "ghcr.io/grischatdev/flipbase-chromium-session@sha256:" + "2" * 64,
                    "MARKETPLACE_CHROMIUM_HOST_ID": "fixture-host",
                },
                "volumes": [
                    {"type": "bind", "source": "/var/run/docker.sock", "target": "/var/run/docker.sock"},
                    {"type": "bind", "source": "/opt/flipbase-marketplace/chromium", "target": "/var/lib/flipbase-chromium"},
                ],
                "networks": {
                    "chromium-control": {"aliases": ["chromium-host-control"]},
                    "flipbase-browser": {"ipv4_address": "172.30.88.3"},
                },
                "cap_drop": ["ALL"],
                "security_opt": ["no-new-privileges:true"],
            },
        },
        "networks": {
            "chromium-control": {"internal": True},
            "flipbase-browser": {"external": True},
            "supabase_default": {"external": True},
        },
    }

def changed_paths(before, after, path=()):
    if isinstance(before, dict) and isinstance(after, dict):
        return [change for key in before.keys() | after.keys()
                for change in (changed_paths(before[key], after[key], path + (key,))
                               if key in before and key in after else [path + (key,)])]
    return [] if before == after else [path]

def assert_rejected(operation):
    try:
        operation()
    except rollout.RolloutError as error:
        assert SECRET not in str(error), "Eine Fehlermeldung enthält ein Geheimnis."
        return error
    raise AssertionError("Der unsichere Zustand wurde nicht abgelehnt.")

def stopped_fixture(code=0, **overrides):
    state = {"Status": "exited", "Running": False, "ExitCode": code, "OOMKilled": False, "Dead": False, "Error": ""}
    state.update(overrides)
    return {"Id": "fixture-container", "State": state}

class FakeClock:
    """Gesteuerte Zeit: Wartezeiten laufen ohne echte Pausen."""
    def __init__(self):
        self.now = 0.0
        self.sleeps = 0
        self.on_sleep = None

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps += 1
        self.now += seconds
        if self.on_sleep:
            self.on_sleep(self.sleeps)

def idle_snapshot(live=True):
    return {
        "counts": {key: 0 for key in rollout.COUNT_KEYS},
        "waitingCounts": {key: 0 for key in rollout.COUNT_KEYS if key not in ("sessions", "setups")},
        "liveSessions": [],
        "activeWork": [],
        "runtime": {"live": live, "workerId": "11111111-1111-4111-8111-111111111111", "epoch": 1},
        "listingPermissionHash": "a" * 32,
        "scheduleAuthorizationHash": "b" * 32,
        "unknownMessageEvidence": [],
        "historicalUnknownMessages": 0,
        "historicalUnknownMessagesHash": rollout.fingerprint([]),
        "draft": None,
        "jobs": [],
    }

def manifest_fixture(commit="8f9a81ac02556daf0f7db13b4169c76f703c0d15"):
    return {
        "version": 1, "commit": commit,
        "worker_digest": WORKER.split("@")[1], "broker_digest": BROKER.split("@")[1],
        "session_digest": SESSION.split("@")[1],
        "runtime_sha256": "35664496128a85590a98a13cf0b7aceaa0cc9ef1c6888caa32a2076ddf90df83",
    }

def unknown_message_fixture():
    return {
        "id": "10000000-1111-4111-8111-111111111111", "state": "outcome_unknown", "executionMode": "cloud",
        "workspaceId": "20000000-1111-4111-8111-111111111111", "connectionId": "30000000-1111-4111-8111-111111111111",
        "requestedBy": "40000000-1111-4111-8111-111111111111", "sessionId": "50000000-1111-4111-8111-111111111111",
        "workerId": "60000000-1111-4111-8111-111111111111", "workerEpoch": 7,
        "runnerId": "70000000-1111-4111-8111-111111111111", "claimTokenHash": "a" * 32, "payloadHash": "b" * 64,
        "externalMessageId": None, "errorCode": "reply_unconfirmed", "createdAt": "2026-10-08T21:52:42+00:00",
        "updatedAt": "2026-10-08T21:52:52+00:00", "startedAt": "2026-10-08T21:52:45+00:00",
        "leaseExpiresAt": None, "leaseExpired": True,
        "session": {
            "id": "50000000-1111-4111-8111-111111111111", "workspaceId": "20000000-1111-4111-8111-111111111111",
            "connectionId": "30000000-1111-4111-8111-111111111111", "startedBy": "40000000-1111-4111-8111-111111111111",
            "workerId": "60000000-1111-4111-8111-111111111111", "workerEpoch": 7, "state": "closed",
            "providerStoppedAt": "2026-10-08T21:52:53+00:00", "providerStopped": True,
        },
    }

class RolloutFixture:
    def __enter__(self):
        self.stack = contextlib.ExitStack()
        self.directory = Path(self.stack.enter_context(tempfile.TemporaryDirectory(prefix="flipbase-rollout-test-")))
        self.state_dir = self.directory / "state"
        self.state_dir.mkdir(mode=0o700)
        self.source = self.directory / "active-compose.json"
        self.baseline = compose_fixture()
        self.source.write_text(json.dumps(self.baseline), encoding="utf-8")
        self.source.chmod(0o600)
        self.calls = []
        self.sql_calls = []
        self.unexpected_calls = []
        self.operation_phases = []
        self.output = io.StringIO()
        self.counts = idle_snapshot()["counts"]
        self.after_worker_counts = {}
        self.after_broker_counts = {}
        self.unknown_messages = []
        self.after_worker_unknown_messages = None
        self.after_broker_unknown_messages = None
        self.sessions = []
        self.after_worker_sessions = []
        self.worker_stopped = False
        self.broker_stopped = False
        self.started = False
        self.worker_exit = 0
        self.broker_exit = 143
        self.worker_oom = False
        self.runtime_after_worker = False
        self.active_worker_id = "11111111-1111-4111-8111-111111111111"
        self.active_epoch = 1
        self.next_worker_id = "22222222-2222-4222-8222-222222222222"
        self.next_epoch = 2
        self.worker_restarts = 0
        self.broker_restarts = 0
        self.fail_stage = None
        self.permission_hash = "a" * 32
        self.schedule_hash = "b" * 32
        self.image_ids = {image: "sha256:" + digit * 64 for image, digit in ((WORKER, "4"), (BROKER, "5"), (SESSION, "6"))}
        self.context = {
            "project": "flipbase-chromium-pilot",
            "source": str(self.source),
            "working_dir": str(self.directory),
        }
        for key, service, digit in (("worker", "marketplace-worker", "a"), ("broker", "chromium-host-broker", "b")):
            self.context[key] = {
                "Id": digit * 64,
                "RestartCount": 0,
                "Name": "/flipbase-marketplace-worker" if key == "worker" else "/fixture-broker",
                "State": {"Status": "running", "Running": True, "OOMKilled": False, "Dead": False, "StartedAt": "2026-11-13T10:00:00Z", "Health": {"Status": "healthy"}},
                "Config": {
                    "Image": self.baseline["services"][service]["image"],
                    "Env": ["SUPABASE_SERVICE_ROLE_KEY=" + SECRET],
                    "Labels": {"com.docker.compose.config-hash": digit * 64},
                },
            }
        self.stack.enter_context(mock.patch.object(rollout, "BASE_DIR", self.directory))
        self.stack.enter_context(mock.patch.object(rollout, "STATE_DIR", self.state_dir))
        # Root-/Host-Dateirechte sind außerhalb dieser Prozess-Fixture; Journal-I/O bleibt echt.
        self.stack.enter_context(mock.patch.object(rollout, "trusted_path", side_effect=self.trusted_path))
        self.stack.enter_context(mock.patch.object(rollout, "rollout_lock", side_effect=contextlib.nullcontext))
        self.stack.enter_context(mock.patch.object(rollout, "discover_active", side_effect=lambda: copy.deepcopy(self.context)))
        self.stack.enter_context(mock.patch.object(rollout, "run_command", side_effect=self.run_command))
        self.health = self.stack.enter_context(mock.patch.object(rollout, "public_health", return_value={"ok": True, "apiVersion": 2, "readOnly": False}))
        # Ohne ausdrückliche Wartezeit lehnen die Prüfungen sofort ab.
        self.clock = FakeClock()
        self.stack.enter_context(mock.patch.object(rollout, "time", self.clock))
        self.stack.enter_context(mock.patch.object(rollout, "IDLE_WAIT_SECONDS", 0))
        self.stack.enter_context(contextlib.redirect_stdout(self.output))
        self.stack.enter_context(contextlib.redirect_stderr(self.output))
        return self

    def __exit__(self, kind, value, traceback):
        self.stack.close()
        assert not self.unexpected_calls, "Ein nicht modellierter Docker-Aufruf wurde versucht."
        assert SECRET not in self.output.getvalue(), "Eine Konsolenausgabe enthält ein Geheimnis."

    def trusted_path(self, path, **kwargs):
        result = Path(path)
        assert result == self.directory or self.directory in result.parents
        assert result.exists()
        return result

    def journal(self):
        path = self.state_dir / "journal.json"
        return json.loads(path.read_text()) if path.exists() else None

    def select_manifest(self, manifest):
        self.state_dir = self.directory / ("deploy-" + manifest["commit"] + "-" + rollout.fingerprint(manifest))
        self.state_dir.mkdir(mode=0o700, exist_ok=True)
        for repository, field, digit in zip(rollout.IMAGE_REPOSITORIES, ("worker_digest", "broker_digest", "session_digest"), ("4", "5", "6")):
            self.image_ids[repository + "@" + manifest[field]] = "sha256:" + digit * 64

    def snapshot(self):
        snapshot = idle_snapshot(live=not self.worker_stopped or self.started)
        snapshot["counts"].update(self.counts)
        snapshot["listingPermissionHash"] = self.permission_hash
        snapshot["scheduleAuthorizationHash"] = self.schedule_hash
        snapshot["runtime"]["workerId"] = self.next_worker_id if self.started else self.active_worker_id
        snapshot["runtime"]["epoch"] = self.next_epoch if self.started else self.active_epoch
        snapshot["unknownMessageEvidence"] = copy.deepcopy(self.unknown_messages)
        if self.worker_stopped and not self.started:
            snapshot["runtime"]["live"] = self.runtime_after_worker
            snapshot["counts"].update(self.after_worker_counts)
            if self.after_worker_unknown_messages is not None:
                snapshot["unknownMessageEvidence"] = copy.deepcopy(self.after_worker_unknown_messages)
        if self.broker_stopped and not self.started:
            snapshot["counts"].update(self.after_broker_counts)
            if self.after_broker_unknown_messages is not None:
                snapshot["unknownMessageEvidence"] = copy.deepcopy(self.after_broker_unknown_messages)
        return snapshot

    def run_command(self, args, *, input_text=None, timeout=60):
        args = list(args)
        self.calls.append((args, timeout))
        if args[:2] == ["docker", "pull"]:
            assert args[2] in self.image_ids
            return ""
        if args[:3] == ["docker", "image", "inspect"]:
            image = args[3]
            return json.dumps([{"Id": self.image_ids[image], "RepoDigests": [image], "Os": "linux", "Architecture": "amd64"}])
        if args[:2] == ["docker", "compose"]:
            if "config" in args and "--hash" in args:
                key = "worker" if args[-1] == "marketplace-worker" else "broker"
                return args[-1] + " " + self.context[key]["Config"]["Labels"]["com.docker.compose.config-hash"]
            if args[-3:] == ["config", "--format", "json"]:
                path = Path(args[args.index("--file") + 1])
                value = json.loads(path.read_text())
                if path.name in ("compose.release.json", "compose.previous.json"):
                    def resolve_dollars(item):
                        if isinstance(item, str):
                            return item.replace("$$", "$")
                        if isinstance(item, list):
                            return [resolve_dollars(child) for child in item]
                        if isinstance(item, dict):
                            return {key: resolve_dollars(child) for key, child in item.items()}
                        return item
                    value = resolve_dollars(value)
                return json.dumps(value)
            if "up" in args:
                self.operation_phases.append(("start", self.journal()["phase"]))
                self.started = True
                self.context["source"] = str(self.state_dir / "compose.release.json")
                for key, image, digit in (("worker", rollout.WORKER_IMAGE, "c"), ("broker", rollout.BROKER_IMAGE, "d")):
                    self.context[key]["Id"] = digit * 64
                    self.context[key]["Config"]["Image"] = image
                    self.context[key]["Image"] = self.image_ids[image]
                    self.context[key]["RestartCount"] = self.worker_restarts if key == "worker" else self.broker_restarts
                    self.context[key]["State"] = {"Status": "running", "Running": True, "OOMKilled": False, "Dead": False, "StartedAt": "2026-11-13T11:00:00Z", "Health": {"Status": "healthy"}}
                if self.fail_stage == "start":
                    raise rollout.RolloutError("Fixture: Start angenommen, Antwort unterbrochen.")
                return ""
        if args[:2] == ["docker", "ps"] and "label=de.flipbase.chromium.role=session" in args:
            return "\n".join(self.sessions + (self.after_worker_sessions if self.worker_stopped and not self.started else []))
        if args[:4] == ["docker", "exec", "-i", "supabase-db"]:
            self.sql_calls.append(input_text)
            return json.dumps(self.snapshot())
        if args[:2] == ["docker", "stop"]:
            key = next(key for key in ("worker", "broker") if self.context[key]["Id"] == args[-1])
            self.operation_phases.append((key, self.journal()["phase"]))
            state = stopped_fixture(self.worker_exit if key == "worker" else self.broker_exit)["State"]
            if key == "worker":
                self.worker_stopped = True
                state["OOMKilled"] = self.worker_oom
            else:
                self.broker_stopped = True
            self.context[key]["State"] = state
            if self.fail_stage == key:
                raise rollout.RolloutError("Fixture: Stopp angenommen, Antwort unterbrochen.")
            return args[-1]
        if args[:2] == ["docker", "inspect"]:
            return json.dumps([next(item for key, item in self.context.items() if key in ("worker", "broker") and item["Id"] == args[2])])
        if args[:2] == ["docker", "run"] and args[-2] in self.image_ids:
            return rollout.RUNTIME_SHA256 + "  " + rollout.RUNTIME_PATH
        if args[:2] == ["docker", "exec"] and args[-2:] == ["sha256sum", rollout.RUNTIME_PATH]:
            return rollout.RUNTIME_SHA256 + "  " + rollout.RUNTIME_PATH
        self.unexpected_calls.append(args)
        raise AssertionError("Nicht modellierter Docker-Aufruf.")

    def mutations(self):
        return [args for args, _timeout in self.calls if args[:2] == ["docker", "stop"] or (args[:2] == ["docker", "compose"] and "up" in args)]

def interrupted_preparation(fixture):
    manifest = manifest_fixture()
    fixture.select_manifest(manifest)
    def browser_during_pull(args, **kwargs):
        if args[:2] == ["docker", "pull"] and not fixture.sessions:
            fixture.sessions.append("e" * 64)
        return fixture.run_command(args, **kwargs)
    with mock.patch.object(rollout, "run_command", side_effect=browser_during_pull):
        assert_rejected(lambda: rollout.apply_release(manifest))
    assert fixture.journal()["phase"] == "preparing"
    assert fixture.mutations() == []
    fixture.sessions.clear()
    return manifest
`;
  const result = spawnSync(
    python,
    [
      '-B',
      '-c',
      `${harness}\n${source}\nassert not unexpected_processes, "Ein externer Prozess wurde angesprochen."\n`,
      marketplaceRolloutScript,
      marketplaceDeployScript,
    ],
    { encoding: 'utf8', timeout: 15_000, maxBuffer: 1024 * 1024 },
  );
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.signal, null, result.stderr);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test(
  'Marketplace-Rollout aktualisiert Abbilder und Browserobergrenze und erhält den übrigen Compose-Stand',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
before = compose_fixture()
original = copy.deepcopy(before)
after = rollout.build_release_config(before)
expected = {
    ("services", "marketplace-worker", "image"): WORKER,
    ("services", "chromium-host-broker", "image"): BROKER,
    ("services", "marketplace-worker", "environment", "MARKETPLACE_CHROMIUM_IMAGE"): SESSION,
    ("services", "chromium-host-broker", "environment", "MARKETPLACE_CHROMIUM_IMAGE"): SESSION,
    ("services", "marketplace-worker", "environment", "MARKETPLACE_BROWSER_MAX_CONCURRENT"): "1",
    ("services", "chromium-host-broker", "environment", "MARKETPLACE_BROWSER_MAX_CONCURRENT"): "1",
}
assert set(changed_paths(before, after)) == set(expected)
for path, expected_value in expected.items():
    value = after
    for part in path:
        value = value[part]
    assert value == expected_value
assert before == original, "Die aktive Ausgangskonfiguration darf nicht verändert werden."
rollout.assert_image_only_change(before, after)
after["services"]["marketplace-worker"]["environment"]["EXTRA_VALUE"] = "changed later"
after["services"]["chromium-host-broker"]["volumes"][0]["source"] = "/different.sock"
assert before == original, "Verschachtelte Werte benötigen eine unabhängige Kopie."
`);
  },
);

test(
  'Marketplace-Rollout lehnt zusätzliche Konfigurationsänderungen und fremde Zielimages ab',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
before = compose_fixture()
approved = rollout.build_release_config(before)
changes = [
    lambda c: c["services"]["marketplace-worker"]["environment"].pop("SUPABASE_SERVICE_ROLE_KEY"),
    lambda c: c["services"]["marketplace-worker"].update({"privileged": True}),
    lambda c: c["services"]["chromium-host-broker"]["volumes"][0].update({"source": "/wrong.sock"}),
    lambda c: c["networks"]["chromium-control"].update({"internal": False}),
    lambda c: c["services"].update({"foreign-worker": {"image": WORKER}}),
    lambda c: c["services"]["marketplace-worker"].update({"image": WORKER[:-1] + "0"}),
    lambda c: c["services"]["chromium-host-broker"]["environment"].update({"MARKETPLACE_CHROMIUM_IMAGE": "ghcr.io/grischatdev/flipbase-chromium-session:latest"}),
]
for change in changes:
    candidate = copy.deepcopy(approved)
    change(candidate)
    assert_rejected(lambda: rollout.assert_image_only_change(before, candidate))
assert before == compose_fixture()
`);
  },
);

test(
  'Marketplace-Rollout bricht bei uneindeutiger oder konkurrierender Compose-Konfiguration ab',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
changes = [
    lambda c: c["services"].pop("marketplace-worker"),
    lambda c: c["services"].pop("chromium-host-broker"),
    lambda c: c["services"].update({"foreign-worker": {"image": WORKER}}),
    lambda c: c["services"]["marketplace-worker"].update({"environment": ["MARKETPLACE_CHROMIUM_IMAGE=" + SESSION]}),
    lambda c: c["services"]["chromium-host-broker"]["environment"].pop("MARKETPLACE_CHROMIUM_IMAGE"),
    lambda c: c["services"]["marketplace-worker"].update({"build": {"context": "."}}),
    lambda c: c["services"]["chromium-host-broker"].update({"extends": {"service": "different-broker"}}),
]
for change in changes:
    candidate = compose_fixture()
    change(candidate)
    original = copy.deepcopy(candidate)
    assert_rejected(lambda: rollout.build_release_config(candidate))
    assert candidate == original
`);
  },
);

test(
  'Marketplace-Rollout akzeptiert SIGTERM-Code 143 ausschließlich beim sauber beendeten Broker',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
rollout.assert_stopped(stopped_fixture())
rollout.assert_stopped(stopped_fixture(), broker=True)
rollout.assert_stopped(stopped_fixture(143), broker=True)
assert_rejected(lambda: rollout.assert_stopped(stopped_fixture(143)))
for broker in (False, True):
    for state in (
        stopped_fixture(137),
        stopped_fixture(1),
        stopped_fixture(0, Running=True),
        stopped_fixture(0, Status="running"),
        stopped_fixture(0, Status="dead", Dead=True),
        stopped_fixture(0, OOMKilled=True),
        stopped_fixture(143, OOMKilled=True),
        {"State": {"Status": "exited", "ExitCode": 0}},
        {},
    ):
        assert_rejected(lambda: rollout.assert_stopped(state, broker=broker))
`);
  },
);

test(
  'Marketplace-Rollout erhält wartende Aufträge und prüft laufende neue Sitzungen gegen ihren Besitzer',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
snapshot = idle_snapshot()
snapshot["waitingCounts"]["accountActions"] = 50
snapshot["waitingCounts"]["messages"] = 7
rollout.assert_preflight(snapshot)
snapshot["counts"]["accountActions"] = 1
assert_rejected(lambda: rollout.assert_preflight(snapshot))
assert_rejected(lambda: rollout.assert_preflight(snapshot, allow_active=True))
for invalid in (-1, True, None, "50"):
    candidate = idle_snapshot()
    candidate["waitingCounts"]["accountActions"] = invalid
    assert_rejected(lambda: rollout.assert_preflight(candidate))

context = {"broker": {"Config": {"Env": ["MARKETPLACE_CHROMIUM_HOST_ID=pilot-01"]}},
    "worker": {"State": {"StartedAt": "2026-11-13T11:00:00Z"}}}
snapshot = idle_snapshot()
snapshot["counts"]["sessions"] = 1
snapshot["liveSessions"] = [{"profileId": "chromium_test", "workerId": snapshot["runtime"]["workerId"],
    "workerEpoch": 1, "state": "active", "expiresAt": "2099-01-01T00:00:00Z"}]
container = {"Config": {"Image": SESSION, "Labels": {"de.flipbase.chromium.role": "session",
    "de.flipbase.chromium.host": "pilot-01", "de.flipbase.chromium.profile": "chromium_test"}},
    "Created": "2026-11-13T11:00:01Z",
    "State": {"Running": True, "Paused": False, "Dead": False, "OOMKilled": False,"StartedAt":"2026-11-13T11:00:02Z"}}
with mock.patch.object(rollout, "inspect_container", return_value=container):
    rollout.verify_new_sessions(context, snapshot, ["a" * 64])
    assert_rejected(lambda: rollout.verify_new_sessions(context, snapshot, ["a" * 64, "b" * 64]))
    for field, invalid in (("workerId", "other-worker"), ("workerEpoch", 2), ("state", "stopping"), ("expiresAt", "2000-01-01T00:00:00Z")):
        candidate = copy.deepcopy(snapshot)
        candidate["liveSessions"][0][field] = invalid
        assert_rejected(lambda: rollout.verify_new_sessions(context, candidate, ["a" * 64]))
    container["Config"]["Labels"]["de.flipbase.chromium.profile"] = "foreign"
    assert_rejected(lambda: rollout.verify_new_sessions(context, snapshot, ["a" * 64]))

baseline = compose_fixture()
baseline["services"]["chromium-host-broker"]["environment"]["MARKETPLACE_BROWSER_MAX_CONCURRENT"] = "2"
release = rollout.build_release_config(baseline)
assert all(release["services"][key]["environment"]["MARKETPLACE_BROWSER_MAX_CONCURRENT"] == "2" for key in rollout.SERVICES)
for invalid in ("0", "9", "2x", 2, None):
    baseline["services"]["chromium-host-broker"]["environment"]["MARKETPLACE_BROWSER_MAX_CONCURRENT"] = invalid
    assert_rejected(lambda: rollout.build_release_config(baseline))
`);
  },
);

test(
  'Marketplace-Rollout lehnt alte physische Container trotz passender neuer Profilbindung ab',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
snapshot=idle_snapshot()
snapshot["counts"]["sessions"]=1
snapshot["liveSessions"]=[{"profileId":"chromium_test","workerId":snapshot["runtime"]["workerId"],"workerEpoch":1,"state":"active","expiresAt":"2099-01-01T00:00:00Z"}]
context={"broker":{"Config":{"Env":["MARKETPLACE_CHROMIUM_HOST_ID=pilot-01"]}},"worker":{"State":{"StartedAt":"2026-11-13T11:00:00Z"}}}
container={"Created":"2026-11-13T11:00:01Z","Config":{"Image":SESSION,"Labels":{"de.flipbase.chromium.role":"session","de.flipbase.chromium.host":"pilot-01","de.flipbase.chromium.profile":"chromium_test"}},"State":{"StartedAt":"2026-11-13T11:00:02Z","Running":True,"Paused":False,"Dead":False,"OOMKilled":False}}
with mock.patch.object(rollout,"inspect_container",return_value=container):
    rollout.verify_new_sessions(context,snapshot,["a"*64])
    for field in ("Created","StartedAt"):
        for value in ("2020-01-01T00:00:00Z",None,"invalid","2026-11-13T11:00:00"):
            candidate=copy.deepcopy(container)
            (candidate if field=="Created" else candidate["State"])[field]=value
            with mock.patch.object(rollout,"inspect_container",return_value=candidate):
                assert_rejected(lambda:rollout.verify_new_sessions(context,snapshot,["a"*64]))
`);
  },
);

test(
  'Marketplace-Rollout erlaubt aktive Aufträge nur mit vollständig passender neuer Workerbindung',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
now=rollout.datetime.datetime.now(rollout.datetime.timezone.utc)
uuid="30000000-1111-4111-8111-111111111111"
for family in rollout.COUNT_KEYS:
    if family=="sessions":continue
    snapshot=idle_snapshot();snapshot["counts"][family]=1
    assert_rejected(lambda:rollout.assert_preflight(snapshot,allow_active=True))
    job={"family":family,"id":uuid,"workspaceId":uuid,"connectionId":uuid,"requestedBy":uuid,"sessionId":uuid,
      "workerId":snapshot["runtime"]["workerId"],"workerEpoch":1,"leaseExpiresAt":(now+rollout.datetime.timedelta(seconds=90)).isoformat(),
      "session":{"id":uuid,"workspaceId":uuid,"connectionId":uuid,"startedBy":uuid,"workerId":snapshot["runtime"]["workerId"],"workerEpoch":1,
        "state":"closed","expiresAt":(now+rollout.datetime.timedelta(seconds=90)).isoformat(),"providerStoppedAt":now.isoformat()}}
    snapshot["activeWork"]=[job]
    rollout.assert_preflight(snapshot,allow_active=True)
    for field,value in (("workerId","20000000-1111-4111-8111-111111111111"),("workerEpoch",2),("session",None),("leaseExpiresAt","2000-01-01T00:00:00Z")):
        candidate=copy.deepcopy(snapshot);candidate["activeWork"][0][field]=value
        assert_rejected(lambda:rollout.assert_preflight(candidate,allow_active=True))
    for field,value in (("id","20000000-1111-4111-8111-111111111111"),("workerEpoch",2),("startedBy","20000000-1111-4111-8111-111111111111"),("providerStoppedAt",None),("providerStoppedAt",(now-rollout.datetime.timedelta(seconds=91)).isoformat())):
        candidate=copy.deepcopy(snapshot);candidate["activeWork"][0]["session"][field]=value
        assert_rejected(lambda:rollout.assert_preflight(candidate,allow_active=True))
    candidate=copy.deepcopy(snapshot);candidate["activeWork"].append(copy.deepcopy(job))
    assert_rejected(lambda:rollout.assert_preflight(candidate,allow_active=True))
`);
  },
);

test(
  'Marketplace-Rollout gibt bei Prozessfehlern und Zeitüberschreitungen keine Zugangsdaten aus',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
cases = [
    {"return_value": subprocess.CompletedProcess(["fixture"], 1, SECRET, "stderr " + SECRET)},
    {"side_effect": subprocess.TimeoutExpired(["fixture", SECRET], 60, output=SECRET, stderr=SECRET)},
    {"side_effect": OSError("fixture executable " + SECRET)},
]
for behavior in cases:
    captured = io.StringIO()
    with mock.patch("subprocess.run", **behavior), contextlib.redirect_stdout(captured), contextlib.redirect_stderr(captured):
        error = assert_rejected(lambda: rollout.run_command(["fixture", SECRET], input_text=SECRET))
    assert SECRET not in captured.getvalue() + str(error)
`);
  },
);

test(
  'Marketplace-Rollout sperrt jede aktive oder unbekannte Auftragsklasse und eine unklare Runtime',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
rollout.assert_preflight(idle_snapshot())
rollout.assert_preflight(idle_snapshot(False), drained=True)
assert_rejected(lambda: rollout.assert_preflight(idle_snapshot(), drained=True))
for key in idle_snapshot()["counts"]:
    for value in (1, -1, True, None, "0", SECRET):
        snapshot = idle_snapshot()
        snapshot["counts"][key] = value
        assert_rejected(lambda: rollout.assert_preflight(snapshot))
    snapshot = idle_snapshot()
    del snapshot["counts"][key]
    assert_rejected(lambda: rollout.assert_preflight(snapshot))
for counts in (None, [], {}, {**idle_snapshot()["counts"], "unknownQueue": 0}):
    snapshot = idle_snapshot()
    snapshot["counts"] = counts
    assert_rejected(lambda: rollout.assert_preflight(snapshot))
for runtime in (None, {}, {"live": 0}, {"live": "false"}, {"live": None}):
    snapshot = idle_snapshot()
    snapshot["runtime"] = runtime
    assert_rejected(lambda: rollout.assert_preflight(snapshot))
assert_rejected(lambda: rollout.assert_preflight(None))
`);
  },
);

test(
  'Marketplace-Rollout bereitet private Snapshots vor, ohne Dienste oder Berechtigungen zu ändern',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    original_source = fixture.source.read_bytes()
    rollout.prepare()
    assert fixture.journal()["phase"] == "prepared"
    assert fixture.source.read_bytes() == original_source
    assert fixture.mutations() == []
    pulls = [args[2] for args, _timeout in fixture.calls if args[:2] == ["docker", "pull"]]
    assert pulls == [WORKER, BROKER, SESSION]
    plan = rollout.load_plan()
    assert plan["authorization"] == {"listingPermissionHash": "a" * 32, "scheduleAuthorizationHash": "b" * 32, "historicalUnknownMessagesHash": rollout.fingerprint([])}
    assert set(plan["images"]) == {WORKER, BROKER, SESSION}
    for name in ("journal.json", "plan.json", "baseline.json", "compose.previous.json", "compose.release.json"):
        assert (fixture.state_dir / name).stat().st_mode & 0o777 == 0o600
    target = json.loads((fixture.state_dir / "compose.release.json").read_text())
    previous = json.loads((fixture.state_dir / "compose.previous.json").read_text())
    for config in (target, previous):
        assert config["services"]["marketplace-worker"]["environment"]["EXTRA_VALUE"] == "leading space # dollar $$ and newline\nstay unchanged"
    assert SECRET not in (fixture.state_dir / "journal.json").read_text()
    assert_rejected(rollout.prepare)
    assert fixture.mutations() == []
`);
  },
);

test(
  'Marketplace-Rollout hält 780/180 Sekunden und Journal vor Worker, Broker und gemeinsamem Start ein',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    rollout.prepare()
    rollout.deploy()
    operations = fixture.mutations()
    assert len(operations) == 3
    assert operations[0] == ["docker", "stop", "--timeout", "780", "a" * 64]
    assert operations[1] == ["docker", "stop", "--timeout", "180", "b" * 64]
    start = operations[2]
    assert start[:2] == ["docker", "compose"]
    assert start[start.index("--file") + 1] == str(fixture.state_dir / "compose.release.json")
    assert start[start.index("--project-name") + 1] == "flipbase-chromium-pilot"
    assert start[start.index("up") + 1:] == ["--detach", "--no-deps", "--no-build", "--pull", "never", "chromium-host-broker", "marketplace-worker"]
    assert [timeout for args, timeout in fixture.calls if args[:2] == ["docker", "stop"]] == [810, 210]
    assert fixture.operation_phases == [
        ("worker", "worker_stop_started"),
        ("broker", "broker_stop_started"),
        ("start", "start_started"),
    ]
    assert [entry["phase"] for entry in fixture.journal()["history"]] == [
        "preparing", "prepared", "worker_stop_started", "worker_stopped",
        "broker_stop_started", "broker_stopped", "start_started", "verifying", "verified",
    ]
    fixture.health.assert_called_once()
    rollout.verify()
    assert fixture.mutations() == operations
    assert fixture.journal()["phase"] == "verified"
`);
  },
);

test(
  'Marketplace-Rollout startet bei unsauberem Drain, neuen Jobs oder verbliebenen Browsern keinen Dienst',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
scenarios = [
    ("offene Aufträge vor dem Stopp", lambda f: f.counts.update({"listingJobs": 1}), 0),
    ("Browser vor dem Stopp", lambda f: f.sessions.append("e" * 64), 0),
    ("Worker-SIGTERM statt sauberem Exit", lambda f: setattr(f, "worker_exit", 143), 1),
    ("Worker-Kill", lambda f: setattr(f, "worker_exit", 137), 1),
    ("Worker-OOM", lambda f: setattr(f, "worker_oom", True), 1),
    ("Runtime-Lease bleibt aktiv", lambda f: setattr(f, "runtime_after_worker", True), 1),
    ("neue Operation beim Drain", lambda f: f.after_worker_counts.update({"operations": 1}), 1),
    ("neuer Browser beim Drain", lambda f: f.after_worker_sessions.append("e" * 64), 1),
    ("Broker-Fehler", lambda f: setattr(f, "broker_exit", 1), 2),
    ("neue Outbox nach Brokerstopp", lambda f: f.after_broker_counts.update({"messages": 1}), 2),
]
for label, change, expected_stops in scenarios:
    with RolloutFixture() as fixture:
        rollout.prepare()
        change(fixture)
        assert_rejected(rollout.deploy)
        operations = fixture.mutations()
        assert len(operations) == expected_stops, label
        assert all(args[:2] == ["docker", "stop"] for args in operations), label
        fixture.health.assert_not_called()
`);
  },
);

test(
  'Marketplace-Rollout wiederholt nach unklarer Stopp- oder Startantwort keine Mutation',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for stage, phase, expected_operations in (
    ("worker", "worker_stop_started", 1),
    ("broker", "broker_stop_started", 2),
    ("start", "start_started", 3),
):
    with RolloutFixture() as fixture:
        rollout.prepare()
        fixture.fail_stage = stage
        assert_rejected(rollout.deploy)
        assert fixture.journal()["phase"] == phase
        operations = copy.deepcopy(fixture.mutations())
        assert len(operations) == expected_operations
        fixture.fail_stage = None
        assert_rejected(rollout.deploy)
        assert_rejected(rollout.prepare)
        assert fixture.mutations() == operations
        assert fixture.journal()["phase"] == phase
        if stage == "start":
            rollout.verify()
            assert fixture.journal()["phase"] == "verified"
            assert fixture.mutations() == operations
`);
  },
);

test(
  'Marketplace-Rollout sperrt veränderte Pläne, Container, Images und Freigaben vor dem ersten Stopp',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
def alter_release_file(fixture):
    path = fixture.state_dir / "compose.release.json"
    path.write_text(path.read_text() + "\n", encoding="utf-8")

def alter_source_file(fixture):
    fixture.source.write_text(fixture.source.read_text() + "\n", encoding="utf-8")

for change in (
    alter_release_file,
    alter_source_file,
    lambda f: setattr(f, "permission_hash", "c" * 32),
    lambda f: setattr(f, "active_worker_id", "33333333-3333-4333-8333-333333333333"),
    lambda f: setattr(f, "active_epoch", 2),
    lambda f: f.image_ids.update({WORKER: "sha256:" + "f" * 64}),
    lambda f: f.context["worker"].update({"Id": "f" * 64}),
):
    with RolloutFixture() as fixture:
        rollout.prepare()
        change(fixture)
        assert_rejected(rollout.deploy)
        assert fixture.mutations() == []
        assert fixture.journal()["phase"] == "prepared"
`);
  },
);

test(
  'Marketplace-Rollout bestätigt keinen Abschluss mit alter Lease oder neu gestarteten Containern',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for change in (
    lambda f: setattr(f, "next_worker_id", f.active_worker_id),
    lambda f: setattr(f, "next_epoch", f.active_epoch),
    lambda f: setattr(f, "next_epoch", 0),
    lambda f: setattr(f, "next_worker_id", "unknown"),
    lambda f: setattr(f, "worker_restarts", 1),
    lambda f: setattr(f, "broker_restarts", 1),
):
    with RolloutFixture() as fixture:
        rollout.prepare()
        change(fixture)
        assert_rejected(rollout.deploy)
        operations = copy.deepcopy(fixture.mutations())
        assert len(operations) == 3
        assert fixture.journal()["phase"] == "verifying"
        assert_rejected(rollout.deploy)
        assert fixture.mutations() == operations
        assert fixture.journal()["phase"] == "verifying"
`);
  },
);

test(
  'Marketplace-Rollout zeigt Status und Jobs ohne Umgebungswerte, Nachrichten oder Providerantworten',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    snapshot = idle_snapshot()
    snapshot["counts"]["messages"] = SECRET
    snapshot["draft"] = {"revision": 7, "photos": 10, "priceCents": "7990", "packageSizeId": "2", "content": SECRET}
    snapshot["jobs"] = [{"id": 71, "revision": 7, "state": "failed", "error": "package_match", "receipt": False, "providerResponse": SECRET}]
    snapshot["outbox"] = [{"kind": "message", "id": 9, "state": "outcome_unknown", "error": None, "body": SECRET, "providerResponse": SECRET}]
    snapshot["private"] = SECRET
    with mock.patch.object(rollout, "read_jobs", return_value=snapshot):
        rollout.status()
        rollout.jobs()
    assert "messages: unbekannt" in fixture.output.getvalue()
    assert "GESPERRT" in fixture.output.getvalue()
    assert fixture.mutations() == []
`);
  },
);

test(
  'Marketplace-Rollout lehnt fremde Docker-Endpunkte ab und hält unerwartete CLI-Fehler geheim',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for key in ("DOCKER_HOST", "DOCKER_CONTEXT"):
    output = io.StringIO()
    with mock.patch.dict(os.environ, {key: SECRET}, clear=True), mock.patch.object(rollout.os, "geteuid", return_value=0), mock.patch.object(rollout, "run_command") as command, contextlib.redirect_stderr(output):
        assert rollout.main(["status"]) == 1
        command.assert_not_called()
    assert SECRET not in output.getvalue()

output = io.StringIO()
with mock.patch.dict(os.environ, {}, clear=True), mock.patch.object(rollout.os, "geteuid", return_value=0), mock.patch.object(rollout, "run_command", return_value="default\n"), mock.patch.object(rollout, "status", side_effect=RuntimeError(SECRET)), contextlib.redirect_stderr(output):
    assert rollout.main(["status"]) == 1
assert SECRET not in output.getvalue()
`);
  },
);

test(
  'Marketplace-Rollout trennt unbekannten Versandausgang von vollständig beendetem Cloud-Versuch',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    fixture.unknown_messages = [unknown_message_fixture()]
    original = copy.deepcopy(fixture.unknown_messages)
    snapshot = rollout.read_jobs()
    assert snapshot["counts"]["messages"] == 0
    assert snapshot["historicalUnknownMessages"] == 1
    assert snapshot["historicalUnknownMessagesHash"] == rollout.fingerprint(original)
    rollout.assert_preflight(snapshot)
    rollout.prepare()
    rollout.deploy()
    assert fixture.journal()["phase"] == "verified"
    assert fixture.unknown_messages == original
    assert rollout.load_plan()["authorization"]["historicalUnknownMessagesHash"] == rollout.fingerprint(original)
    rollout.jobs()
    assert "Historische Nachrichten mit unbekanntem Versandausgang: 1" in fixture.output.getvalue()
    assert "kein Versandnachweis und keine Wiederholung" in fixture.output.getvalue()
    assert all(sql.startswith("\nbegin isolation level repeatable read read only;") and sql.rstrip().endswith("rollback;") for sql in fixture.sql_calls)
    assert not any("update public." in sql or "delete from" in sql or "marketplace_retry_message" in sql for sql in fixture.sql_calls)
`);
  },
);

test(
  'Marketplace-Rollout blockiert unbekannte Nachrichten bei jeder fehlenden oder fremden Ausführungsbindung',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
changes = [
    lambda row: row.update({"session": None}),
    lambda row: row.update({"leaseExpired": False}),
    lambda row: row.update({"leaseExpired": None}),
    lambda row: row.update({"claimTokenHash": None}),
    lambda row: row.update({"runnerId": None}),
    lambda row: row.update({"workerEpoch": True}),
    lambda row: row.update({"externalMessageId": "12345"}),
    lambda row: row["session"].update({"state": "active"}),
    lambda row: row["session"].update({"state": "stopping"}),
    lambda row: row["session"].update({"providerStoppedAt": None}),
    lambda row: row["session"].update({"providerStoppedAt": "not-a-timestamp"}),
    lambda row: row["session"].update({"providerStopped": False}),
]
for field in ("id", "workspaceId", "connectionId", "startedBy", "workerId", "workerEpoch"):
    changes.append(lambda row, field=field: row["session"].pop(field))
    changes.append(lambda row, field=field: row["session"].update({field: 99 if field == "workerEpoch" else "ffffffff-1111-4111-8111-111111111111"}))
for change in changes:
    with RolloutFixture() as fixture:
        row = unknown_message_fixture()
        change(row)
        fixture.unknown_messages = [row]
        snapshot = rollout.read_jobs()
        assert snapshot["counts"]["messages"] == 1
        assert snapshot["historicalUnknownMessages"] == 0
        assert_rejected(rollout.prepare)
        assert fixture.mutations() == []
with RolloutFixture() as fixture:
    fixture.unknown_messages = [unknown_message_fixture(), unknown_message_fixture()]
    assert_rejected(rollout.read_jobs)
`);
  },
);

test(
  'Marketplace-Rollout behält globale Sitzungs- und Browserblockaden bei historischen Nachrichten bei',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for change in (
    lambda fixture: fixture.counts.update({"sessions": 1}),
    lambda fixture: fixture.sessions.append("e" * 64),
    lambda fixture: fixture.counts.update({"listingJobs": 1}),
    lambda fixture: fixture.counts.update({"operations": 1}),
    lambda fixture: fixture.counts.update({"favorites": 1}),
    lambda fixture: fixture.counts.update({"negotiations": 1}),
):
    with RolloutFixture() as fixture:
        fixture.unknown_messages = [unknown_message_fixture()]
        change(fixture)
        assert_rejected(rollout.prepare)
        assert fixture.mutations() == []
`);
  },
);

test(
  'Marketplace-Rollout stoppt bei verändertem historischem Beleg vor, während und nach dem Drain',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for stage, mutations in (("pull", 0), ("before-stop", 0), ("worker", 1), ("broker", 2), ("verify", 3)):
    for change in ("late-receipt", "different-claim"):
        with RolloutFixture() as fixture:
            row = unknown_message_fixture()
            fixture.unknown_messages = [row]
            changed = [] if change == "late-receipt" else [{**row, "claimTokenHash": "c" * 32}]
            if stage == "pull":
                normal_command = fixture.run_command
                def command(args, **kwargs):
                    result = normal_command(args, **kwargs)
                    if args[:2] == ["docker", "pull"]:
                        fixture.unknown_messages = copy.deepcopy(changed)
                    return result
                with mock.patch.object(rollout, "run_command", side_effect=command):
                    assert_rejected(rollout.prepare)
            else:
                rollout.prepare()
                if stage == "before-stop":
                    fixture.unknown_messages = copy.deepcopy(changed)
                elif stage == "worker":
                    fixture.after_worker_unknown_messages = changed
                elif stage == "broker":
                    fixture.after_broker_unknown_messages = changed
                elif stage == "verify":
                    def health():
                        fixture.unknown_messages = copy.deepcopy(changed)
                        return {"ok": True, "apiVersion": 2, "readOnly": False}
                    fixture.health.side_effect = health
                assert_rejected(rollout.deploy)
            assert len(fixture.mutations()) == mutations, (stage, change)
            assert fixture.journal()["phase"] != "verified"
`);
  },
);

test(
  'Marketplace-SSH akzeptiert nur vollständige Manifeste und feste Image-Repositories',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
approved = manifest_fixture()
assert rollout.validate_manifest(approved) == approved
old_values = (rollout.RELEASE, rollout.IMAGES, rollout.STATE_DIR)
with rollout.configured_release(approved):
    assert rollout.RELEASE == approved["commit"]
    assert rollout.IMAGES == (WORKER, BROKER, SESSION)
    assert rollout.STATE_DIR.name == "deploy-" + approved["commit"] + "-" + rollout.fingerprint(approved)
assert (rollout.RELEASE, rollout.IMAGES, rollout.STATE_DIR) == old_values
for candidate in (None, [], {}, {**approved, "command": SECRET}, {**approved, "version": True}, {**approved, "version": 2}):
    assert_rejected(lambda: rollout.validate_manifest(candidate))
for key in approved:
    candidate = {name: value for name, value in approved.items() if name != key}
    assert_rejected(lambda: rollout.validate_manifest(candidate))
for key in ("commit", "runtime_sha256", "worker_digest", "broker_digest", "session_digest"):
    for value in (None, True, 12, "", SECRET, "../unsafe", approved[key] + "\n", approved[key].upper()):
        assert_rejected(lambda: rollout.validate_manifest({**approved, key: value}))
with RolloutFixture() as fixture:
    manifest = {**approved, "commit": "a" * 40, "worker_digest": "sha256:" + "a" * 64}
    with rollout.configured_release(manifest):
        target = rollout.build_release_config(fixture.baseline)
        assert target["services"]["marketplace-worker"]["image"] == "ghcr.io/grischatdev/flipbase-marketplace-worker@sha256:" + "a" * 64
        assert len(changed_paths(fixture.baseline, target)) == 6
`);
  },
);

test(
  'Marketplace-SSH lehnt doppelte Felder, Zusatzdaten und übergroße Eingaben ab',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
assert entry.parse_request(json.dumps(manifest_fixture()).encode()) == manifest_fixture()
for payload in (b"", b"{" * 4097, b"\xff", b'{"commit":"a","commit":"b"}', b"{} {}", (SECRET * 500).encode()):
    try:
        entry.parse_request(payload)
    except entry.DeploymentError as error:
        assert SECRET not in str(error)
    else:
        raise AssertionError("Unsichere SSH-Eingabe wurde angenommen.")
reader = mock.Mock()
reader.read.return_value = json.dumps(manifest_fixture()).encode()
with mock.patch.object(entry.signal, "signal", return_value=entry.signal.SIG_DFL) as handler, mock.patch.object(entry.signal, "setitimer", return_value=(0.0, 0.0)) as timer:
    assert entry.read_request(reader) == manifest_fixture()
    reader.read.assert_called_once_with(4097)
    assert timer.call_args_list[0].args == (entry.signal.ITIMER_REAL, 10)
    assert timer.call_args_list[-1].args == (entry.signal.ITIMER_REAL, 0.0, 0.0)
`);
  },
);

test(
  'Marketplace-SSH erlaubt keine Shellbefehle, Argumente oder geerbte Docker-Overrides',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for command in ("", "sh", "marketplace-deploy-v1;id", " marketplace-status-v1", "marketplace-status-v1\n", "marketplace-deploy-v1 --force", "scp -t /tmp/file"):
    output = io.StringIO()
    with mock.patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": command}, clear=True), mock.patch.object(entry, "load_engine") as loader, contextlib.redirect_stderr(output):
        assert entry.main([]) == 1
        loader.assert_not_called()
for arguments in (["--help"], [SECRET]):
    with mock.patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": "marketplace-status-v1"}, clear=True), mock.patch.object(entry, "load_engine") as loader, contextlib.redirect_stderr(io.StringIO()):
        assert entry.main(arguments) == 1
        loader.assert_not_called()
for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_API_VERSION", "COMPOSE_FILE", "COMPOSE_PROJECT_NAME"):
    with mock.patch.dict(os.environ, {key: SECRET}, clear=True), mock.patch.object(entry.tempfile, "TemporaryDirectory") as directory:
        try:
            with entry.clean_environment():
                raise AssertionError("Override wurde akzeptiert.")
        except entry.DeploymentError as error:
            assert SECRET not in str(error)
        directory.assert_not_called()
with tempfile.TemporaryDirectory() as directory:
    supplied = {"SSH_ORIGINAL_COMMAND": "marketplace-status-v1", "PATH": SECRET, "HOME": SECRET, "HTTPS_PROXY": SECRET, "BASH_ENV": SECRET, "PYTHONPATH": SECRET}
    with mock.patch.dict(os.environ, supplied, clear=True), mock.patch.object(entry.tempfile, "TemporaryDirectory", return_value=contextlib.nullcontext(directory)) as temporary:
        with entry.clean_environment():
            assert dict(os.environ) == {"PATH": "/usr/bin:/bin", "HOME": "/root", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "DOCKER_CONFIG": directory}
            assert list(Path(directory).iterdir()) == []
            assert Path(directory).stat().st_mode & 0o777 == 0o700
        assert dict(os.environ) == supplied
        assert temporary.call_args.kwargs["dir"] == "/run"
`);
  },
);

test(
  'Marketplace-SSH hält den Hostlock auch bei verschachtelten Rolloutphasen durchgehend',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture, mock.patch.object(rollout, "GLOBAL_LOCK", fixture.directory / "deploy.lock"), mock.patch.object(rollout, "ensure_state_dir"), mock.patch.object(rollout.os, "fstat") as fstat:
    real_fstat = os.stat
    # Nur die Eigentümerprüfung des Dateideskriptors ist auf unprivilegierten CI-Runnern ersetzt.
    fstat.return_value = type("Info", (), {"st_mode": 0o100600, "st_uid": 0})()
    with mock.patch.object(rollout.Path, "stat", autospec=True, side_effect=lambda path, **kw: type("Info", (), {"st_mode": 0o40700, "st_uid": 0})() if path == fixture.directory else real_fstat(path, **kw)):
        with real_rollout_lock():
            assert rollout._LOCK_DEPTH == 1
            with real_rollout_lock():
                assert rollout._LOCK_DEPTH == 2
                other = os.open(rollout.GLOBAL_LOCK, os.O_RDWR)
                try:
                    try:
                        rollout.fcntl.flock(other, rollout.fcntl.LOCK_EX | rollout.fcntl.LOCK_NB)
                    except BlockingIOError:
                        pass
                    else:
                        raise AssertionError("Der innere Ablauf hat den Hostlock freigegeben.")
                finally:
                    os.close(other)
            assert rollout._LOCK_DEPTH == 1
        assert rollout._LOCK_DEPTH == 0
        with real_rollout_lock():
            assert rollout._LOCK_DEPTH == 1
`);
  },
);

test(
  'Marketplace-SSH verifiziert Wiederholungen ohne neue Stopps und sperrt manipulierte Istzustände',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    manifest = manifest_fixture()
    fixture.select_manifest(manifest)
    result = rollout.apply_release(manifest)
    assert result["commit"] == manifest["commit"] and result["phase"] == "verified"
    operations = fixture.mutations()
    assert len(operations) == 3
    assert rollout.read_deployment_record() == {"version": 1, "phase": "verified", "manifest": manifest}
    assert rollout.apply_release(manifest) == result
    assert fixture.mutations() == operations
    assert fixture.health.call_count == 2
    fixture.context["worker"]["RestartCount"] = 1
    assert_rejected(lambda: rollout.apply_release(manifest))
    assert fixture.mutations() == operations
    assert (fixture.directory / "deployment-state.json").stat().st_mode & 0o777 == 0o600
`);
  },
);

test(
  'Marketplace-SSH wartet vor dem ersten Stopp auf Leerlauf statt abzubrechen',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
def waiting_fixture(fixture):
    rollout.IDLE_WAIT_SECONDS = 1800
    manifest = manifest_fixture()
    fixture.select_manifest(manifest)
    return manifest

# Laufender Auftrag beim Start: warten, ohne Journal, dann regulär ausliefern.
with RolloutFixture() as fixture:
    manifest = waiting_fixture(fixture)
    fixture.counts["accountActions"] = 1
    fixture.clock.on_sleep = lambda count: count == 3 and fixture.counts.update(accountActions=0)
    assert rollout.apply_release(manifest)["phase"] == "verified"
    assert fixture.clock.sleeps == 3
    assert len(fixture.mutations()) == 3
    assert [entry["phase"] for entry in fixture.journal()["history"]].count("preparing") == 1
    assert fixture.output.getvalue().count("wartet auf Leerlauf") == 1

# Browsersitzung beginnt während des Abbilderladens: Vorbereitung wird fortgesetzt.
with RolloutFixture() as fixture:
    manifest = waiting_fixture(fixture)
    original_pull = fixture.run_command
    def browser_during_pull(args, **kwargs):
        if args[:2] == ["docker", "pull"] and not fixture.sessions and fixture.clock.sleeps == 0:
            fixture.sessions.append("e" * 64)
        return original_pull(args, **kwargs)
    fixture.clock.on_sleep = lambda count: fixture.sessions.clear()
    with mock.patch.object(rollout, "run_command", side_effect=browser_during_pull):
        assert rollout.apply_release(manifest)["phase"] == "verified"
    assert fixture.clock.sleeps == 1
    assert len(fixture.mutations()) == 3
    assert [entry["phase"] for entry in fixture.journal()["history"]].count("preparing") == 1

# Auftrag startet nach der Vorbereitung, unmittelbar vor dem Workerstopp.
with RolloutFixture() as fixture:
    manifest = waiting_fixture(fixture)
    original_record = rollout.write_deployment_record
    def busy_before_stop(approved, phase):
        original_record(approved, phase)
        if phase == "pending" and fixture.clock.sleeps == 0:
            fixture.counts["listingJobs"] = 1
    fixture.clock.on_sleep = lambda count: fixture.counts.update(listingJobs=0)
    with mock.patch.object(rollout, "write_deployment_record", side_effect=busy_before_stop):
        assert rollout.apply_release(manifest)["phase"] == "verified"
    assert fixture.clock.sleeps == 1
    assert len(fixture.mutations()) == 3
    assert fixture.operation_phases[0] == ("worker", "worker_stop_started")

# Dauerhaft beschäftigt: begrenzte Wartezeit, kein Dienst gestoppt.
with RolloutFixture() as fixture:
    manifest = waiting_fixture(fixture)
    fixture.counts["operations"] = 1
    error = assert_rejected(lambda: rollout.apply_release(manifest))
    assert isinstance(error, rollout.RolloutBusy) and "noch kein Dienst gestoppt" in str(error)
    assert fixture.clock.now <= 1800 and fixture.clock.sleeps == 1800 // rollout.IDLE_POLL_SECONDS
    assert fixture.mutations() == []
    assert fixture.journal() is None

# Nach dem Workerstopp wird nie gewartet oder wiederholt.
with RolloutFixture() as fixture:
    manifest = waiting_fixture(fixture)
    fixture.after_worker_counts = {"listingJobs": 1}
    assert_rejected(lambda: rollout.apply_release(manifest))
    assert fixture.clock.sleeps == 0
    assert fixture.journal()["phase"] == "worker_stop_started"
    assert len(fixture.mutations()) == 1
`);
  },
);

test(
  'Marketplace-SSH setzt eine durch Browser unterbrochene Vorbereitung nach dessen Ende sicher fort',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    original_source = fixture.source.read_bytes()
    manifest = interrupted_preparation(fixture)
    original_journal = (fixture.state_dir / "journal.json").read_bytes()
    fixture.sessions.append("e" * 64)
    assert_rejected(lambda: rollout.apply_release(manifest))
    assert fixture.mutations() == []
    assert (fixture.state_dir / "journal.json").read_bytes() == original_journal
    fixture.sessions.clear()
    assert rollout.apply_release(manifest)["phase"] == "verified"
    assert fixture.source.read_bytes() == original_source
    assert len(fixture.mutations()) == 3
    assert fixture.journal()["history"][0]["phase"] == "preparing"
    assert [entry["phase"] for entry in fixture.journal()["history"]].count("preparing") == 1
    assert rollout.read_deployment_record()["manifest"] == manifest
`);
  },
);

test(
  'Marketplace-SSH baut nach unterbrochenen Vorbereitungsdateien einen vollständig geprüften Plan neu auf',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for failed_file in ("baseline.json", "compose.previous.json", "compose.release.json", "plan.json", "prepared"):
    with RolloutFixture() as fixture:
        manifest = manifest_fixture()
        fixture.select_manifest(manifest)
        original_write = rollout.write_json
        def interrupted_write(name, value):
            if name == failed_file or (failed_file == "prepared" and name == "journal.json" and value.get("phase") == "prepared"):
                raise rollout.RolloutError("Fixture: Vorbereitung unterbrochen.")
            original_write(name, value)
        with mock.patch.object(rollout, "write_json", side_effect=interrupted_write):
            assert_rejected(lambda: rollout.apply_release(manifest))
        assert fixture.journal()["phase"] == "preparing"
        assert fixture.mutations() == []
        assert rollout.apply_release(manifest)["phase"] == "verified", failed_file
        assert len(fixture.mutations()) == 3
        assert fixture.operation_phases == [("worker", "worker_stop_started"), ("broker", "broker_stop_started"), ("start", "start_started")]
`);
  },
);

test(
  'Marketplace-SSH prüft Images nach unterbrochenem Download oder Runtime-Abgleich erneut vor dem Stopp',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for stage, image in (("pull", WORKER), ("pull", SESSION), ("runtime", BROKER)):
    with RolloutFixture() as fixture:
        manifest = manifest_fixture()
        fixture.select_manifest(manifest)
        def interrupted_image(args, **kwargs):
            if ((stage == "pull" and args[:2] == ["docker", "pull"] and args[2] == image)
                    or (stage == "runtime" and args[:2] == ["docker", "run"] and args[-2] == image)):
                raise rollout.RolloutError("Fixture: Imageprüfung unterbrochen.")
            return fixture.run_command(args, **kwargs)
        with mock.patch.object(rollout, "run_command", side_effect=interrupted_image):
            assert_rejected(lambda: rollout.apply_release(manifest))
        assert fixture.mutations() == []
        assert fixture.journal()["phase"] == "preparing"
        fixture.calls.clear()
        assert rollout.apply_release(manifest)["phase"] == "verified"
        first_stop = next(index for index, (args, _) in enumerate(fixture.calls) if args[:2] == ["docker", "stop"])
        before_stop = fixture.calls[:first_stop]
        assert [args[2] for args, _ in before_stop if args[:2] == ["docker", "pull"]] == [WORKER, BROKER, SESSION]
        assert [args[-2] for args, _ in before_stop if args[:2] == ["docker", "run"]] == [WORKER, BROKER, SESSION]
        assert len(fixture.mutations()) == 3
`);
  },
);

test(
  'Marketplace-SSH sperrt die Wiederaufnahme bei verändertem Ausgangsstand oder unvollständigen Belegen',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
def remove_checkpoint(fixture):
    journal = fixture.journal()
    journal.pop("preparation", None)
    (fixture.state_dir / "journal.json").write_text(json.dumps(journal))

def disguise_stop(fixture):
    journal = fixture.journal()
    journal["history"].append({"phase": "worker_stop_started", "at": "2026-11-13T11:00:00Z"})
    (fixture.state_dir / "journal.json").write_text(json.dumps(journal))

scenarios = [
    ("fehlender Ausgangsbeleg", remove_checkpoint),
    ("Stopp in der Historie", disguise_stop),
    ("fremde Zustandsdatei", lambda f: (f.state_dir / "unknown.json").write_text("{}")),
    ("andere Compose-Quelldatei", lambda f: f.source.write_text(f.source.read_text() + "\n")),
    ("geänderte Konfiguration", lambda f: (f.baseline["services"]["marketplace-worker"].update({"labels": {"changed": "yes"}}), f.source.write_text(json.dumps(f.baseline)))),
    ("anderer Worker", lambda f: f.context["worker"].update({"Id": "f" * 64})),
    ("anderer Broker", lambda f: f.context["broker"].update({"Id": "f" * 64})),
    ("Worker neu gestartet", lambda f: f.context["worker"]["State"].update({"StartedAt": "2026-11-13T10:30:00Z"})),
    ("Broker neu gestartet", lambda f: f.context["broker"]["State"].update({"StartedAt": "2026-11-13T10:30:00Z"})),
    ("Neustartzähler geändert", lambda f: f.context["worker"].update({"RestartCount": 1})),
    ("fehlende Containerstartzeit", lambda f: f.context["worker"]["State"].pop("StartedAt")),
    ("ungültiger Neustartzähler", lambda f: f.context["worker"].update({"RestartCount": True})),
    ("Freigaben geändert", lambda f: setattr(f, "permission_hash", "c" * 32)),
    ("Zeitplanfreigaben geändert", lambda f: setattr(f, "schedule_hash", "c" * 32)),
    ("Runtimebesitzer geändert", lambda f: setattr(f, "active_worker_id", "33333333-3333-4333-8333-333333333333")),
    ("Runtime-Epoch geändert", lambda f: setattr(f, "active_epoch", 2)),
]
for label, change in scenarios:
    with RolloutFixture() as fixture:
        manifest = interrupted_preparation(fixture)
        change(fixture)
        previous_files = {path.name: path.read_bytes() for path in fixture.state_dir.iterdir()}
        assert_rejected(lambda: rollout.apply_release(manifest))
        assert fixture.mutations() == [], label
        assert {path.name: path.read_bytes() for path in fixture.state_dir.iterdir()} == previous_files, label
        assert rollout.read_deployment_record() is None, label
`);
  },
);

test(
  'Marketplace-SSH setzt eine Vorbereitung mit bereits begonnenem Deploymentbeleg nicht zurück',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    manifest = interrupted_preparation(fixture)
    rollout.write_deployment_record(manifest, "pending")
    previous_files = {path.name: path.read_bytes() for path in fixture.state_dir.iterdir()}
    assert_rejected(lambda: rollout.apply_release(manifest))
    assert fixture.mutations() == []
    assert {path.name: path.read_bytes() for path in fixture.state_dir.iterdir()} == previous_files
    assert rollout.read_deployment_record()["phase"] == "pending"
`);
  },
);

test(
  'Marketplace-SSH lässt nach unklarem Stopp keinen anderen Release zu und wiederholt keine Mutation',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
for stage in ("worker", "broker", "start"):
    with RolloutFixture() as fixture:
        manifest = manifest_fixture()
        fixture.select_manifest(manifest)
        fixture.fail_stage = stage
        assert_rejected(lambda: rollout.apply_release(manifest))
        operations = fixture.mutations()
        assert rollout.read_deployment_record()["phase"] == "pending"
        assert_rejected(lambda: rollout.apply_release({**manifest, "commit": "a" * 40}))
        assert fixture.mutations() == operations
        if stage == "start":
            fixture.fail_stage = None
            assert rollout.apply_release(manifest)["phase"] == "verified"
        else:
            assert_rejected(lambda: rollout.apply_release(manifest))
        assert fixture.mutations() == operations
`);
  },
);

test(
  'Marketplace-SSH rollt spätere Releases mit getrennten Belegen aus und verhindert alte Wiederholungen',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    first = manifest_fixture()
    fixture.select_manifest(first)
    rollout.apply_release(first)
    old_directory = fixture.state_dir
    second = {**first, "commit": "c" * 40, "worker_digest": "sha256:" + "a" * 64, "broker_digest": "sha256:" + "b" * 64, "session_digest": "sha256:" + "c" * 64, "runtime_sha256": "d" * 64}
    fixture.active_worker_id = fixture.next_worker_id
    fixture.active_epoch = fixture.next_epoch
    fixture.next_worker_id = "33333333-3333-4333-8333-333333333333"
    fixture.next_epoch = 3
    fixture.worker_stopped = fixture.broker_stopped = fixture.started = False
    fixture.select_manifest(second)
    rollout.apply_release(second)
    assert fixture.state_dir != old_directory
    assert (old_directory / "journal.json").exists()
    assert rollout.read_deployment_record()["manifest"] == second
    assert len(fixture.mutations()) == 6
    operations = fixture.mutations()
    fixture.select_manifest(first)
    assert_rejected(lambda: rollout.apply_release(first))
    assert fixture.mutations() == operations
`);
  },
);

test(
  'Marketplace-SSH gibt beim Status nur betriebliche Daten aus und startet kein Deployment',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
with RolloutFixture() as fixture:
    snapshot = idle_snapshot()
    snapshot.update({"draft": {"content": SECRET}, "jobs": [{"body": SECRET}], "outbox": [{"message": SECRET}]})
    snapshot["counts"]["messages"] = 2
    with mock.patch.object(rollout, "read_jobs", return_value=snapshot) as status_query:
        result = rollout.deployment_status()
    status_query.assert_called_once_with(sql=rollout.STATUS_SQL)
    assert "draft" not in rollout.STATUS_SQL and "content" not in rollout.STATUS_SQL and "message_text" not in rollout.STATUS_SQL
    assert result["blocking_jobs"]["messages"] == 2
    assert result["deployment"] is None
    assert set(result) == {"version", "project", "deployment", "services", "runtime_live", "blocking_jobs", "browser_containers", "historical_unknown_messages", "historical_unknown_evidence_sha256"}
    assert SECRET not in json.dumps(result)
    assert fixture.mutations() == [] and fixture.journal() is None
    output = io.StringIO()
    with mock.patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": "marketplace-status-v1"}, clear=True), mock.patch.object(entry.os, "geteuid", return_value=0), mock.patch.object(entry, "load_engine", return_value=rollout), mock.patch.object(entry, "clean_environment", side_effect=contextlib.nullcontext), mock.patch.object(entry, "read_request") as request, mock.patch.object(rollout, "run_command", return_value="default\n"), mock.patch.object(rollout, "deployment_status", return_value=result), mock.patch.object(rollout, "apply_release") as apply, contextlib.redirect_stdout(output):
        assert entry.main([]) == 0
        request.assert_not_called()
        apply.assert_not_called()
    assert json.loads(output.getvalue()) == result
`);
  },
);

test(
  'Marketplace-SSH zeigt unerwartete Fehler ohne deren geheime Inhalte',
  marketplaceRolloutOptions,
  () => {
    runMarketplaceRolloutPython(String.raw`
output = io.StringIO()
with mock.patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": "marketplace-status-v1"}, clear=True), mock.patch.object(entry.os, "geteuid", return_value=0), mock.patch.object(entry, "load_engine", return_value=rollout), mock.patch.object(entry, "clean_environment", side_effect=contextlib.nullcontext), mock.patch.object(rollout, "run_command", return_value="default\n"), mock.patch.object(rollout, "deployment_status", side_effect=RuntimeError(SECRET)), contextlib.redirect_stderr(output):
    assert entry.main([]) == 1
assert SECRET not in output.getvalue()
`);
  },
);

test(
  'Marketplace-Zugangsinstallation prüft Download, Dateirechte und eingeschränkte Schlüssel atomar',
  marketplaceRolloutOptions,
  () => {
    execFileSync(
      process.env.FLIPBASE_PYTHON ?? 'python3',
      ['-I', '-B', fileURLToPath(new URL('./marketplace-access.test.py', import.meta.url))],
      { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, stdio: 'pipe' },
    );
  },
);

test('Push-Smoke meldet den ursprünglichen Startfehler auch ohne erzeugte Container', async () => {
  const script = await readFile(
    new URL('../services/push-worker/scripts/smoke-functions.mjs', import.meta.url),
    'utf8',
  );
  const startupError = new Error('fixture: runtime image could not be fetched');
  const commands = [];
  const execution = vm.runInNewContext(
    `(async () => { ${script.replace(/^import .*;\r?\n/gmu, '')} })()`,
    {
      assert,
      resolve: (path) => path,
      process: {
        argv: ['node', 'smoke-functions.mjs', 'fixture-image', '/fixture', 'a'.repeat(40)],
        pid: 123,
        stderr: { write() {} },
      },
      execFileSync: (_command, args) => {
        commands.push([...args]);
        if (args[0] === 'run') throw startupError;
        if (args[0] === 'logs') throw new Error('fixture: no such container');
        return '';
      },
    },
  );
  await assert.rejects(execution, (error) => error === startupError);
  assert.ok(
    commands.find((args) => args[0] === 'run')?.includes('ghcr.io/supabase/edge-runtime:v1.73.5'),
    'Unveränderte Runtime-Version aus der offiziellen GHCR-Registry',
  );
  assert.deepEqual(
    commands.filter((args) => args[0] === 'logs').map((args) => args[1]),
    ['push-functions-smoke-123', 'push-gateway-smoke-123'],
  );
  assert.ok(commands.some((args) => args.join(' ') === 'network rm push-functions-smoke-123'));
});

test('Produktions-Nginx akzeptiert die tatsächlichen Auslieferungsregeln', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const source = await readFile(dockerfile, 'utf8');
  const image = source.match(/^FROM (nginx:[^\s]+) AS production$/mu)?.[1];
  assert.ok(image, 'Die Prüfung muss das tatsächliche Produktions-Nginx verwenden.');
  execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '--mount',
      `type=bind,source=${join(root, 'docker/nginx.conf')},target=/etc/nginx/conf.d/default.conf,readonly`,
      '--mount',
      `type=bind,source=${join(root, 'docker/security-headers.conf')},target=/etc/nginx/security-headers.conf,readonly`,
      image,
      'nginx',
      '-t',
    ],
    { stdio: 'pipe' },
  );
  const archiveRoot = await mkdtemp(join(tmpdir(), 'flipbase-nginx-archive-'));
  const container = `flipbase-archive-${process.pid}-${Date.now()}`;
  try {
    // mkdtemp setzt 0700; wie beim echten öffentlichen Archiv muss auch
    // der unprivilegierte Nginx-Prozess dieses Verzeichnis betreten können.
    await chmod(archiveRoot, 0o755);
    await mkdir(join(archiveRoot, 'a'.repeat(64)), { mode: 0o755 });
    await writeFile(join(archiveRoot, 'a'.repeat(64), 'old.js'), 'previous bytes', { mode: 0o644 });
    await writeFile(join(archiveRoot, 'a'.repeat(64), 'worker-ABCDEFGH.js'), 'photo worker', {
      mode: 0o644,
    });
    execFileSync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        container,
        '--mount',
        `type=bind,source=${join(root, 'docker/nginx.conf')},target=/etc/nginx/conf.d/default.conf,readonly`,
        '--mount',
        `type=bind,source=${join(root, 'docker/security-headers.conf')},target=/etc/nginx/security-headers.conf,readonly`,
        '--mount',
        `type=bind,source=${archiveRoot},target=/usr/share/nginx/html/app-builds,readonly`,
        image,
      ],
      { stdio: 'pipe' },
    );
    // HTTP im tatsächlichen Nginx-Container funktioniert auch bei einem
    // getrennten Docker-Daemon, ohne Hostports oder fremde Netzwerke zu ändern.
    const request = (path) =>
      spawnSync('docker', ['exec', container, 'wget', '-S', '-O', '-', `http://127.0.0.1${path}`], {
        encoding: 'utf8',
      });
    let ready;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      ready = request('/healthz');
      if (ready.status === 0) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.equal(ready?.status, 0, ready?.stderr);
    const response = request(`/app-builds/${'a'.repeat(64)}/old.js`);
    assert.equal(response.status, 0, response.stderr);
    assert.match(response.stderr, /HTTP\/1\.1 200/);
    assert.equal(response.stdout, 'previous bytes');
    assert.match(response.stderr, /Cache-Control:.*immutable/i);
    const missing = request(`/app-builds/${'a'.repeat(64)}/missing.js`);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /HTTP\/1\.1 404/);
    assert.match(response.stderr, /Content-Security-Policy:.*script-src 'self';/i);
    const photoWorker = request(`/app-builds/${'a'.repeat(64)}/worker-ABCDEFGH.js`);
    assert.equal(photoWorker.status, 0, photoWorker.stderr);
    assert.match(
      photoWorker.stderr,
      /Content-Security-Policy:.*script-src 'self' 'wasm-unsafe-eval';/i,
    );
  } finally {
    execFileSync('docker', ['rm', '-f', container], { stdio: 'pipe' });
    await rm(archiveRoot, { recursive: true, force: true });
  }
});

test('Push-Compose erbt Supabasezugang und trennt Router/JWT ohne neue Hostports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-push-compose-'));
  try {
    const base = join(root, 'docker-compose.yml');
    await writeFile(
      base,
      `services:
  auth:
    image: supabase/gotrue:v2.199.0
    container_name: supabase-auth
    environment:
      GOTRUE_API_HOST: 0.0.0.0
      GOTRUE_API_PORT: '9999'
      GOTRUE_SESSIONS_TIMEBOX: 720h
      GOTRUE_SESSIONS_INACTIVITY_TIMEOUT: 168h
      GOTRUE_JWT_EXP: '900'
      GOTRUE_JWT_ISSUER: https://api.example.test/auth/v1
      GOTRUE_JWT_KEYS: fixture-signing-keys
  functions:
    image: supabase/edge-runtime:v1.73.5
    command: [start, --main-service, /home/deno/functions/main]
    environment:
      VERIFY_JWT: 'true'
      SUPABASE_URL: http://kong:8000
      SUPABASE_SERVICE_ROLE_KEY: fixture-server-only
    volumes:
      - ./original-functions:/home/deno/functions
`,
    );
    const compose = JSON.parse(
      execFileSync(
        'docker',
        [
          'compose',
          '-f',
          base,
          '-f',
          fileURLToPath(new URL('../deploy/docker-compose.push-functions.yml', import.meta.url)),
          'config',
          '--format',
          'json',
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PUSH_FUNCTIONS_DIRECTORY: join(root, 'release-functions'),
            FLIPBASE_SUPABASE_DIRECTORY: root,
            FLIPBASE_PUSH_IMAGE: `ghcr.io/grischatdev/flipbase-push@sha256:${'b'.repeat(64)}`,
            FLIPBASE_PUSH_COMMIT: 'a'.repeat(40),
          },
        },
      ),
    );
    assert.equal(compose.services.functions.environment.VERIFY_JWT, 'true');
    const functions = compose.services['push-functions'];
    assert.equal(functions.environment.VERIFY_JWT, 'false');
    assert.equal(functions.environment.SUPABASE_SERVICE_ROLE_KEY, 'fixture-server-only');
    assert.deepEqual(functions.command, [
      'start',
      '--main-service',
      '/home/deno/functions/push-main',
    ]);
    assert.equal(
      functions.volumes.filter((volume) => volume.target === '/home/deno/functions').length,
      1,
    );
    assert.equal(
      functions.volumes.find((volume) => volume.target === '/home/deno/functions').read_only,
      true,
    );
    assert.equal(functions.ports, undefined);
    const auth = compose.services.auth;
    const oauth = compose.services['ai-auth'];
    assert.equal(auth.environment.GOTRUE_SESSIONS_TIMEBOX, '720h');
    assert.equal(auth.environment.GOTRUE_SESSIONS_INACTIVITY_TIMEOUT, '168h');
    assert.equal(oauth.image, auth.image);
    assert.equal(oauth.network_mode, 'service:push-functions');
    assert.equal(oauth.ports, undefined);
    assert.equal(oauth.environment.GOTRUE_API_HOST, '127.0.0.1');
    assert.equal(
      functions.environment.AI_CONNECTION_NATIVE_TOKEN_URL,
      'http://127.0.0.1:9999/oauth/token',
    );
    for (const key of ['GOTRUE_SESSIONS_TIMEBOX', 'GOTRUE_SESSIONS_INACTIVITY_TIMEOUT'])
      assert.equal(oauth.environment[key] ?? null, null);
    for (const key of ['GOTRUE_JWT_EXP', 'GOTRUE_JWT_ISSUER', 'GOTRUE_JWT_KEYS'])
      assert.equal(oauth.environment[key], auth.environment[key]);
    assert.equal(oauth.environment.GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED, 'true');
    assert.equal(
      oauth.environment.GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI,
      'pg-functions://postgres/public/ai_connection_access_token_hook',
    );
    assert.equal(oauth.environment.GOTRUE_OAUTH_SERVER_ENABLED, 'true');
    assert.equal(oauth.environment.GOTRUE_DISABLE_SIGNUP, 'true');
    const gateway = compose.services['push-gateway'];
    assert.equal(gateway.ports, undefined);
    assert.equal(gateway.environment.SUPABASE_SERVICE_ROLE_KEY, undefined);
    assert.equal(gateway.read_only, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Geschuetzte Pushkonfiguration gilt fuer Functions und Worker mit Standard-aus und Kill-Switch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-push-runtime-'));
  const environmentFile = join(root, 'push.env');
  const supabaseEnvironmentFile = join(root, '.env');
  const defaultsEnvironmentFile = join(root, 'push-defaults.env');
  const base = join(root, 'docker-compose.yml');
  try {
    await writeFile(
      base,
      'services:\n  auth:\n    image: supabase/gotrue:v2.199.0\n  functions:\n    image: supabase/edge-runtime:v1.73.5\n    environment:\n      SUPABASE_URL: ${SUPABASE_URL}\n      SUPABASE_SERVICE_ROLE_KEY: ${SUPABASE_SERVICE_ROLE_KEY}\n',
    );
    await writeFile(
      supabaseEnvironmentFile,
      'SUPABASE_URL=http://kong:8000\nSUPABASE_SERVICE_ROLE_KEY=fixture-main-server-key\nWEB_PUSH_ENABLED=true\nWEB_PUSH_ALLOW_ALL=true\nWEB_PUSH_PILOT_USER_IDS=stale-main-user\nWEB_PUSH_PILOT_DEVICE_IDS=stale-main-device\nWEB_PUSH_VAPID_PUBLIC_KEY=stale-main-public-key\nWEB_PUSH_VAPID_KEY_ID=stale-main-key-id\nWEB_PUSH_ALLOWED_ORIGINS=https://stale.example.test\n',
    );
    const defaults =
      (await readFile(deployScript, 'utf8')).match(
        /^  cat > "\$PUSH_DEFAULTS_ENV_FILE" <<'PUSH_DEFAULTS'\n([\s\S]*?)\nPUSH_DEFAULTS$/mu,
      )?.[1] ?? '';
    await writeFile(defaultsEnvironmentFile, `${defaults}\n`);
    const environment = {
      ...process.env,
      PUSH_ENV_FILE: environmentFile,
      PUSH_FUNCTIONS_DIRECTORY: join(root, 'release-functions'),
      FLIPBASE_SUPABASE_DIRECTORY: root,
      FLIPBASE_PUSH_IMAGE: `ghcr.io/grischatdev/flipbase-push@sha256:${'b'.repeat(64)}`,
      FLIPBASE_PUSH_COMMIT: 'a'.repeat(40),
    };
    // Fremde Shellwerte sollen den Konfigurationsfall nicht beeinflussen.
    for (const variable of Object.keys(environment)) {
      if (variable.startsWith('WEB_PUSH_')) delete environment[variable];
    }
    const render = (worker, overrides = {}) =>
      JSON.parse(
        execFileSync(
          'docker',
          [
            'compose',
            ...(worker
              ? []
              : ['--env-file', supabaseEnvironmentFile, '--env-file', defaultsEnvironmentFile]),
            '--env-file',
            environmentFile,
            ...(worker ? [] : ['-f', base]),
            '-f',
            fileURLToPath(
              new URL(
                worker
                  ? '../deploy/docker-compose.push.yml'
                  : '../deploy/docker-compose.push-functions.yml',
                import.meta.url,
              ),
            ),
            'config',
            '--format',
            'json',
          ],
          { encoding: 'utf8', env: { ...environment, ...overrides } },
        ),
      ).services[worker ? 'push-worker' : 'push-functions'].environment;
    const protectedConfiguration = {
      WEB_PUSH_ENABLED: 'true',
      WEB_PUSH_ALLOW_ALL: 'false',
      WEB_PUSH_PILOT_USER_IDS: '11111111-1111-4111-8111-111111111111',
      WEB_PUSH_PILOT_DEVICE_IDS: '22222222-2222-4222-8222-222222222222',
      WEB_PUSH_VAPID_PUBLIC_KEY: 'fixture-public-key',
      WEB_PUSH_VAPID_KEY_ID: 'fixture-key-id',
      WEB_PUSH_ALLOWED_ORIGINS: 'https://app.example.test',
    };
    const configurationText = Object.entries(protectedConfiguration)
      .map(([name, setting]) => `${name}=${setting}\n`)
      .join('');
    await writeFile(environmentFile, configurationText, { mode: 0o600 });
    for (const worker of [false, true]) {
      const firstRelease = render(worker);
      const nextRelease = render(worker);
      for (const [name, setting] of Object.entries(protectedConfiguration)) {
        assert.equal(firstRelease[name], setting, name);
        assert.equal(nextRelease[name], setting, name);
      }
      const killed = render(worker, { WEB_PUSH_ENABLED: 'false', WEB_PUSH_ALLOW_ALL: 'false' });
      assert.equal(killed.WEB_PUSH_ENABLED, 'false');
      assert.equal(killed.WEB_PUSH_ALLOW_ALL, 'false');
      // Auch erlaubte Betriebsueberschreibungen muessen beide Dienste gleich erreichen.
      const overridden = render(worker, {
        WEB_PUSH_PILOT_USER_IDS: '33333333-3333-4333-8333-333333333333',
        WEB_PUSH_VAPID_KEY_ID: 'fixture-rotated-key-id',
      });
      assert.equal(overridden.WEB_PUSH_PILOT_USER_IDS, '33333333-3333-4333-8333-333333333333');
      assert.equal(overridden.WEB_PUSH_VAPID_KEY_ID, 'fixture-rotated-key-id');
    }
    assert.equal(await readFile(environmentFile, 'utf8'), configurationText);
    await writeFile(
      environmentFile,
      configurationText.replace('WEB_PUSH_ENABLED=true', 'WEB_PUSH_ENABLED=false'),
    );
    for (const worker of [false, true]) {
      const killed = render(worker);
      assert.equal(killed.WEB_PUSH_ENABLED, 'false');
      assert.equal(killed.WEB_PUSH_ALLOW_ALL, 'false');
      assert.equal(killed.WEB_PUSH_VAPID_KEY_ID, protectedConfiguration.WEB_PUSH_VAPID_KEY_ID);
    }
    await writeFile(environmentFile, 'SUPABASE_URL=https://api.example.test\n');
    for (const worker of [false, true]) {
      const disabled = render(worker);
      assert.equal(disabled.WEB_PUSH_ENABLED, 'false');
      assert.equal(disabled.WEB_PUSH_ALLOW_ALL, 'false');
      assert.equal(disabled.WEB_PUSH_PILOT_USER_IDS, '');
      assert.equal(disabled.WEB_PUSH_PILOT_DEVICE_IDS, '');
      assert.equal(disabled.WEB_PUSH_VAPID_PUBLIC_KEY, '');
      assert.equal(disabled.WEB_PUSH_VAPID_KEY_ID, '');
      assert.equal(disabled.WEB_PUSH_ALLOWED_ORIGINS, 'https://app.flipbase.de');
      if (!worker) {
        assert.equal(disabled.SUPABASE_URL, 'https://api.example.test');
        assert.equal(disabled.SUPABASE_SERVICE_ROLE_KEY, 'fixture-main-server-key');
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test(
  'Pushparser erzwingt Digest, gleiche Commits und Migration vor Functions/Worker/App',
  { skip: process.platform === 'win32' },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'flipbase-push-deploy-'));
    const bin = join(root, 'bin');
    const runtime = join(root, 'push');
    const supabase = join(root, 'supabase');
    const artifact = join(root, 'artifact');
    const appSource = join(root, 'app-source');
    const log = join(root, 'calls.log');
    const appDigest = `sha256:${'a'.repeat(64)}`;
    const pushDigest = `sha256:${'b'.repeat(64)}`;
    const commit = 'a'.repeat(40);
    try {
      for (const directory of [bin, runtime, supabase]) await mkdir(directory, { recursive: true });
      await mkdir(appSource);
      const html = '<html>combined app and push release</html>';
      await writeFile(join(appSource, 'index.html'), html);
      await writeFile(
        join(appSource, 'pwa-assets.json'),
        JSON.stringify({
          version: 1,
          buildId: 'c'.repeat(64),
          assets: [{ url: '/index.html', sha256: createHash('sha256').update(html).digest('hex') }],
        }),
      );
      await writeFile(
        join(root, 'archive-app-build.py'),
        await readFile(new URL('../deploy/archive-app-build.py', import.meta.url)),
      );
      execFileSync(process.execPath, [
        fileURLToPath(new URL('./package-push-functions.mjs', import.meta.url)),
        artifact,
        commit,
      ]);
      await writeFile(join(supabase, 'docker-compose.yml'), 'services: {}\n');
      await writeFile(join(supabase, '.env'), 'TEST=true\n');
      await writeFile(join(root, 'Caddyfile'), 'old proxy configuration\n');
      const configurationText =
        'SUPABASE_URL=https://api.example.test\nWEB_PUSH_ENABLED=true\nWEB_PUSH_ALLOW_ALL=false\nWEB_PUSH_PILOT_USER_IDS=11111111-1111-4111-8111-111111111111\n';
      await writeFile(join(runtime, 'push.env'), configurationText, {
        mode: 0o600,
      });
      // Der CI-Nutzer ist kein root; nur die serverseitige Metadatenabfrage simulieren.
      await writeFile(
        join(bin, 'stat'),
        `#!/bin/bash
if [[ "$1" = -c && "$2" = '%u:%g:%a' && "$3" = "$FIXTURE_PUSH_ENV_FILE" ]]; then
  printf '%s\\n' "\${FIXTURE_PUSH_ENV_METADATA:-0:0:600}"
else
  exec /usr/bin/stat "$@"
fi
`,
        { mode: 0o755 },
      );
      // Die Commitabfrage bleibt simuliert; das App-Archiv wird mit dem echten
      // Python-Programm geprüft, auch bei einer gemeinsamen Pushauslieferung.
      await writeFile(
        join(bin, 'python3'),
        `#!/bin/bash
if [[ "$1" = -c && "$2" = 'import json,sys; print(json.load(open(sys.argv[1]))["commit"])' ]]; then
  exec node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).commit + "\\n")' "$3"
fi
exec /usr/bin/python3 "$@"
`,
        { mode: 0o755 },
      );
      await writeFile(join(root, 'migration-backup.sh'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
      await writeFile(
        join(root, 'apply-release-migrations.sh'),
        '#!/bin/bash\necho "apply migrations" >> "$DOCKER_LOG"\n',
        { mode: 0o755 },
      );
      await writeFile(
        join(bin, 'docker'),
        `#!/bin/bash
echo "$*" >> "$DOCKER_LOG"
case "$1" in
 login) cat >/dev/null ;;
 create) echo artifact-container ;;
 cp)
  case "$2" in
   *:*/archive-app-build.py) cp "$REPO_ROOT/deploy/archive-app-build.py" "$3" ;;
   *:*/usr/share/nginx/html/.) cp -R "$APP_SOURCE/." "$3" ;;
   *:*/push-functions) cp -a "$FUNCTION_ARTIFACT" "$3" ;;
   *:*/docker-compose.push.yml) cp "$REPO_ROOT/deploy/docker-compose.push.yml" "$3" ;;
   *:*/docker-compose.push-functions.yml) cp "$REPO_ROOT/deploy/docker-compose.push-functions.yml" "$3" ;;
   *:*/Caddyfile) cp "$REPO_ROOT/deploy/Caddyfile" "$3" ;;
   *:*/migrations/.) mkdir -p "$3" ;;
   *) exit 92 ;;
  esac ;;
 compose)
  if [[ "$*" = *"docker-compose.push"* ]]; then
    [[ "$*" = *"--env-file $FIXTURE_PUSH_ENV_FILE"* ]] || exit 93
    [[ ! -v WEB_PUSH_ENABLED && ! -v WEB_PUSH_ALLOW_ALL ]] || exit 94
    if [[ "$*" = *"docker-compose.push-functions.yml"* ]]; then
      [[ "$*" = *"--env-file .env --env-file $PUSH_DEFAULTS_ENV_FILE --env-file $FIXTURE_PUSH_ENV_FILE"* ]] || exit 96
      [[ -f "$PUSH_DEFAULTS_ENV_FILE" && "$(stat -c '%a' "$PUSH_DEFAULTS_ENV_FILE")" = 600 ]] || exit 97
      grep -qx 'WEB_PUSH_ENABLED=false' "$PUSH_DEFAULTS_ENV_FILE" || exit 98
      grep -qx 'WEB_PUSH_ALLOW_ALL=false' "$PUSH_DEFAULTS_ENV_FILE" || exit 98
    fi
  fi
  case "$*" in
   *"config --services"*) printf 'push-functions\npush-gateway\nai-auth\n' ;;
   *"config --images web"*) echo "$EXPECTED_APP_IMAGE" ;;
   *"config --images push-worker"*) echo "\${CONFIGURED_PUSH_IMAGE:-$EXPECTED_PUSH_IMAGE}" ;;
  esac ;;
 inspect)
  case "$*" in
   *org.opencontainers.image.revision*) echo "\${PUSH_REVISION:-$EXPECTED_COMMIT}" ;;
   *State.Health.Status*) echo healthy ;;
   *) echo sha256:fixture ;;
  esac ;;
 exec)
  if [[ "$2" = flipbase-web && "$3" = tar ]]; then tar -C "$APP_SOURCE" -cf - .; fi ;;
 pull|up|rm|logout|image) ;;
 *) exit 91 ;;
esac
`,
        { mode: 0o755 },
      );
      const environment = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        FLIPBASE_DEPLOY_DIR: root,
        FLIPBASE_LANDING_DIR: join(root, 'absent'),
        FLIPBASE_CADDY_CONFIG_PATH: join(root, 'Caddyfile'),
        FLIPBASE_PUSH_RUNTIME_DIRECTORY: runtime,
        FLIPBASE_SUPABASE_DIRECTORY: supabase,
        SSH_ORIGINAL_COMMAND: `release-v1 ${appDigest} push ${pushDigest}`,
        DOCKER_LOG: log,
        FUNCTION_ARTIFACT: artifact,
        APP_SOURCE: appSource,
        REPO_ROOT: fileURLToPath(new URL('../', import.meta.url)),
        EXPECTED_APP_IMAGE: `ghcr.io/grischatdev/flipbase@${appDigest}`,
        EXPECTED_PUSH_IMAGE: `ghcr.io/grischatdev/flipbase-push@${pushDigest}`,
        EXPECTED_COMMIT: commit,
        FIXTURE_PUSH_ENV_FILE: join(runtime, 'push.env'),
      };
      const result = await runDeploy(environment);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(
        await readFile(join(root, 'app-builds', 'c'.repeat(64), 'index.html'), 'utf8'),
        html,
      );
      assert.equal(await readFile(join(runtime, 'push.env'), 'utf8'), configurationText);
      const nextRelease = await runDeploy(environment);
      assert.equal(nextRelease.code, 0, nextRelease.stderr);
      assert.equal(await readFile(join(runtime, 'push.env'), 'utf8'), configurationText);
      for (const metadata of ['1001:1001:600', '0:0:644']) {
        const rejected = await runDeploy({ ...environment, FIXTURE_PUSH_ENV_METADATA: metadata });
        assert.equal(rejected.code, 1, metadata);
        assert.match(rejected.stderr, /root-Konfiguration mit Modus0600/u);
      }
      const linkedConfiguration = join(root, 'linked-push.env');
      await symlink(join(runtime, 'push.env'), linkedConfiguration);
      const linkedResult = await runDeploy({ ...environment, PUSH_ENV_FILE: linkedConfiguration });
      assert.equal(linkedResult.code, 1);
      assert.match(linkedResult.stderr, /root-Konfiguration mit Modus0600/u);
      const calls = await readFile(log, 'utf8');
      assert.match(
        calls,
        /caddy reload/u,
        'Push routing must activate without a landing directory',
      );
      const startFunctions = calls.indexOf(
        'up -d --no-deps --pull never --wait --wait-timeout 60 push-functions push-gateway ai-auth',
      );
      assert.ok(calls.indexOf('apply migrations') >= 0);
      assert.ok(calls.indexOf('apply migrations') < startFunctions);
      assert.ok(startFunctions < calls.indexOf('up -d --pull never push-worker'));
      assert.ok(
        calls.indexOf('up -d --pull never push-worker') < calls.indexOf('up -d --pull never web'),
      );
      for (const command of [
        `release-v1 ${appDigest} push latest`,
        `release-v1 ${appDigest} push sha-1234567`,
        `release-v1 ${appDigest} push ${pushDigest} push ${pushDigest}`,
        `web sha-1234567 push ${pushDigest}`,
        `push ${pushDigest};echo pwn`,
        `release-v1 ${appDigest} other ${pushDigest}`,
      ])
        assert.equal(
          (await runDeploy({ ...environment, SSH_ORIGINAL_COMMAND: command })).code,
          2,
          command,
        );
      await writeFile(log, '');
      assert.notEqual((await runDeploy({ ...environment, PUSH_REVISION: 'b'.repeat(40) })).code, 0);
      assert.doesNotMatch(await readFile(log, 'utf8'), /up -d/);
      await writeFile(log, '');
      assert.notEqual(
        (
          await runDeploy({
            ...environment,
            CONFIGURED_PUSH_IMAGE: 'ghcr.io/grischatdev/flipbase-push:latest',
          })
        ).code,
        0,
      );
      assert.doesNotMatch(await readFile(log, 'utf8'), /up -d/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('der Botbrowser wird privat geroutet und mit dem geprüften Release vorbereitet', async () => {
  const [caddy, compose, deploy, webImage] = await Promise.all([
    readFile(new URL('../deploy/Caddyfile', import.meta.url), 'utf8'),
    readFile(new URL('../deploy/docker-compose.sniper.yml', import.meta.url), 'utf8'),
    readFile(deployScript, 'utf8'),
    readFile(dockerfile, 'utf8'),
  ]);
  assert.match(caddy, /handle @sniper_browser\s*\{\s*reverse_proxy 172\.18\.0\.1:8081/u);
  assert.doesNotMatch(caddy, /9228|\/json\/|sniper.*168\.119/u);
  assert.match(compose, /SNIPER_BROWSER_HOST: 172\.18\.0\.1/u);
  assert.match(compose, /shm_size: 512m/u);
  assert.match(compose, /pids_limit: 512/u);
  assert.match(compose, /stop_grace_period: 90s/u);
  assert.match(compose, /mem_limit: 2g/u);
  assert.match(compose, /memswap_limit: 3g/u);
  assert.match(compose, /SYS_CHROOT/u);
  assert.match(compose, /seccomp:/u);
  assert.match(
    webImage,
    /\/app\/deploy\/docker-compose\.sniper\.yml \/opt\/flipbase\/docker-compose\.sniper\.yml/u,
  );
  const preparation = deploy.indexOf('prepare_sniper_browser_runtime');
  const start = deploy.indexOf('up -d --pull never sniper');
  assert.ok(preparation >= 0 && start > preparation);
  assert.match(
    deploy,
    /docker cp "\$artifact_container":\/opt\/flipbase\/docker-compose\.sniper\.yml/u,
  );
  assert.match(deploy, /SUPABASE_ANON_KEY/u);
});

test('öffentliche Proxy-Regeln geben nur die API frei und beantworten alles andere mit 404', async () => {
  const configuration = await readFile(new URL('../deploy/Caddyfile', import.meta.url), 'utf8');
  const publicMatcher = configuration.match(/^\s*@supabase_api path (.+)$/mu)?.[1].split(/\s+/u);
  assert.ok(publicMatcher, 'Die erlaubten öffentlichen API-Pfade müssen ausdrücklich sein.');
  assert.ok(
    publicMatcher.every(
      (path) => !['/mcp', '/mcp/*', '/api/mcp', '/api/mcp/*', '/pg/*', '/*'].includes(path),
    ),
    'Verwaltungszugriff darf nicht von einer öffentlichen API-Freigabe erfasst werden.',
  );
  const apiSite = configuration.slice(
    configuration.indexOf('{$PROXY_DOMAIN} {'),
    configuration.indexOf('\n}\n', configuration.indexOf('{$PROXY_DOMAIN} {')),
  );
  assert.match(apiSite, /\thandle \{\s*respond 404\s*\}/u);
  assert.doesNotMatch(configuration, /studio:3000|authelia|forward_auth|auth\.flipbase\.de/u);
});

test('jede öffentliche TLS-Domain erhält HSTS ohne pauschale Subdomainbindung', async () => {
  const configuration = await readFile(new URL('../deploy/Caddyfile', import.meta.url), 'utf8');
  const sites = configuration
    .split(/^(?=\S.*\{$)/mu)
    .filter((section) => /^\S.*\{$/mu.test(section));
  assert.equal(sites.length, 5);
  const mcp = sites.find((site) => site.startsWith('mcp.flipbase.de {'));
  assert.ok(mcp);
  assert.match(mcp, /@public_mcp path \/ \/\.well-known\/oauth-protected-resource\n/u);
  assert.match(mcp, /reverse_proxy flipbase-push-gateway:4177/u);
  assert.match(mcp, /handle \{\s*respond 404/u);
  for (const site of sites) {
    assert.match(site, />Strict-Transport-Security "max-age=300"/u);
    assert.doesNotMatch(site, /Strict-Transport-Security "[^"]*(?:includeSubDomains|preload)/u);
  }
});

test('Docker-Kontext enthält alle Quellen des tatsächlich erzeugten Pushpakets', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const artifact = await mkdtemp(join(tmpdir(), 'flipbase-push-context-'));
  try {
    execFileSync(process.execPath, [
      join(root, 'scripts/package-push-functions.mjs'),
      artifact,
      'a'.repeat(40),
    ]);
    const rules = (await readFile(join(root, '.dockerignore'), 'utf8')).split(/\r?\n/u);
    const manifest = await readFile(join(artifact, 'manifest.sha256'), 'utf8');
    const files = manifest
      .trim()
      .split('\n')
      .map((entry) => entry.slice(66));
    const packagedFiles = new Set(files);
    assert.ok(files.length > 1, 'Die Prüfung muss das tatsächliche Functionpaket erfassen.');
    for (const file of files) {
      if (file === 'deployment.json') continue;
      const contents = await readFile(join(artifact, file), 'utf8');
      for (const dependency of ts.preProcessFile(contents, true, true).importedFiles) {
        if (!dependency.fileName.startsWith('.')) continue;
        const target = posix.join(posix.dirname(file), dependency.fileName);
        assert.ok(
          packagedFiles.has(target),
          `${file} importiert ${target}, das im Pushpaket fehlt.`,
        );
      }
      if (file.startsWith('push-main/')) {
        const source = `deploy/${file}`;
        for (const exclusion of [
          'deploy',
          'deploy/',
          'deploy/*',
          'deploy/push-main/',
          'deploy/push-main/*',
          source,
        ])
          assert.ok(
            !rules.includes(exclusion),
            `${source} wird aus dem Docker-Kontext ausgeschlossen.`,
          );
        continue;
      }
      const source = `supabase/functions/${file}`;
      assert.ok(
        rules.lastIndexOf(`!${source}`) > rules.lastIndexOf(`${posix.dirname(source)}/*`),
        `${source} fehlt im Docker-Kontext des Pushpakets.`,
      );
    }
  } finally {
    await rm(artifact, { recursive: true, force: true });
  }
});

test('Docker-Kontext enthält alle von Angular verwendeten gemeinsamen Verträge', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const rules = (await readFile(join(root, '.dockerignore'), 'utf8')).split(/\r?\n/u);
  const sharedPrefix = 'supabase/functions/_shared/';
  const resolveContractFiles = (
    directory,
    modulePath,
    fileExists = (file) => existsSync(join(root, file)),
  ) => {
    const contractPath = posix.join(directory, modulePath);
    let files;
    if (/\.[cm]?ts$/u.test(contractPath)) {
      files = [contractPath];
    } else {
      const javascriptExtensions = {
        '.js': ['.ts', '.d.ts'],
        '.mjs': ['.mts', '.d.mts'],
        '.cjs': ['.cts', '.d.cts'],
      };
      const extension = posix.extname(contractPath);
      const sourceExtensions = javascriptExtensions[extension];
      if (sourceExtensions) {
        const basePath = contractPath.slice(0, -extension.length);
        const sourcePath = basePath + sourceExtensions[0];
        files = fileExists(sourcePath)
          ? [sourcePath]
          : [contractPath, basePath + sourceExtensions[1]];
      } else {
        files = [fileExists(`${contractPath}.ts`) ? `${contractPath}.ts` : `${contractPath}.d.ts`];
      }
    }
    for (const file of files) assert.ok(fileExists(file), `${file} fehlt als Vertragsquelle.`);
    return files;
  };

  // Reale JavaScriptmodule benötigen Laufzeit UND passende Typdeklaration im Baukontext.
  for (const [runtimeExtension, sourceExtension, declarationExtension] of [
    ['.js', '.ts', '.d.ts'],
    ['.mjs', '.mts', '.d.mts'],
    ['.cjs', '.cts', '.d.cts'],
  ]) {
    const basePath = `${sharedPrefix}fixture-contract`;
    const runtimePath = basePath + runtimeExtension;
    const declarationPath = basePath + declarationExtension;
    const pair = new Set([runtimePath, declarationPath]);
    const resolveFixture = (files) =>
      resolveContractFiles(sharedPrefix, `fixture-contract${runtimeExtension}`, (file) =>
        files.has(file),
      );
    assert.deepEqual(resolveFixture(pair), [runtimePath, declarationPath]);
    for (const missing of pair) {
      const remaining = new Set(pair);
      remaining.delete(missing);
      assert.throws(() => resolveFixture(remaining), {
        message: `${missing} fehlt als Vertragsquelle.`,
      });
    }
    assert.deepEqual(resolveFixture(new Set([basePath + sourceExtension])), [
      basePath + sourceExtension,
    ]);
  }
  const pending = new Set();
  for (const file of await readdir(join(root, 'src'), { recursive: true })) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
    const source = await readFile(join(root, 'src', file), 'utf8');
    for (const match of source.matchAll(/['"][^'"]*supabase\/functions\/_shared\/([^'"]+)['"]/gu)) {
      for (const contract of resolveContractFiles(sharedPrefix, match[1])) pending.add(contract);
    }
  }
  assert.ok(pending.size > 0, 'Die Prüfung muss tatsächliche Angular-Importe erfassen.');
  for (const file of pending) {
    if (file.startsWith(sharedPrefix)) {
      const allowIndex = rules.lastIndexOf(`!${file}`);
      assert.ok(
        allowIndex > rules.lastIndexOf(`${sharedPrefix}*`),
        `${file} fehlt im Docker-Kontext.`,
      );
    }
    const source = await readFile(join(root, file), 'utf8');
    for (const match of source.matchAll(/from ['"](\.\.?\/[^'"]+)['"]/gu)) {
      for (const contract of resolveContractFiles(posix.dirname(file), match[1]))
        pending.add(contract);
    }
  }
});

test('liefert die passende Caddy-Regel vor der Landingpage aus', async () => {
  const [deploySource, dockerfileSource] = await Promise.all([
    readFile(deployScript, 'utf8'),
    readFile(dockerfile, 'utf8'),
  ]);

  assert.match(
    dockerfileSource,
    /COPY --from=build \/app\/deploy\/Caddyfile \/opt\/flipbase\/Caddyfile/u,
    'Das Release-Abbild muss die geprüfte Caddy-Konfiguration enthalten.',
  );

  const caddyCopy = deploySource.indexOf('docker cp flipbase-web:/opt/flipbase/Caddyfile');
  const caddyReloadAfterCopy = deploySource
    .slice(caddyCopy)
    .search(/caddy reload\s+\\\s*\n\s*--config \/etc\/caddy\/Caddyfile/u);
  const landingCopy = deploySource.indexOf(
    'docker cp flipbase-web:/usr/share/nginx/landing/. "$LANDING_DIRECTORY"/',
  );
  const caddyActivation = deploySource.lastIndexOf(
    'activate_release_caddy_configuration',
    landingCopy,
  );
  const caddyRestoreAfterLandingCopy = deploySource
    .slice(landingCopy)
    .indexOf('restore_caddy_configuration');

  assert.ok(caddyCopy >= 0, 'Das Deployment muss das Caddyfile aus demselben Abbild lesen.');
  assert.ok(caddyReloadAfterCopy >= 0, 'Caddy muss nach dem Kopieren neu geladen werden.');
  assert.ok(
    landingCopy > caddyActivation,
    'Die neue Landingpage darf erst nach der passenden CSP-Regel sichtbar werden.',
  );
  assert.ok(
    caddyRestoreAfterLandingCopy >= 0,
    'Ein fehlgeschlagener Landing-Abgleich muss die vorherige Caddy-Konfiguration wiederherstellen.',
  );
});

test(
  'Digest-Release sperrt SQL-Fehler vor Containerstart und verwendet denselben Digest',
  { skip: process.platform === 'win32' },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'flipbase-release-'));
    const bin = join(root, 'bin');
    await mkdir(bin);
    const digest = `sha256:${'a'.repeat(64)}`;
    const image = `ghcr.io/grischatdev/flipbase@${digest}`;
    try {
      await writeFile(
        join(bin, 'docker'),
        `#!/bin/bash
case "$1" in
 login) cat >/dev/null ;;
 pull) [[ "$2" == "$EXPECTED_IMAGE" ]] || exit 90 ;;
 create) [[ "$2" == "$EXPECTED_IMAGE" ]] || exit 91; echo release-fixture ;;
 cp)
   case "$2" in
     */archive-app-build.py)
       if [[ "$2" == flipbase-web:* ]]; then
         [[ "\${MISSING_CURRENT_ARCHIVER:-0}" != 1 ]] || exit 1
         cp "\${CURRENT_ARCHIVE_SCRIPT:-$ARCHIVE_SCRIPT}" "$3"
       else
         [[ "\${MISSING_ARCHIVER:-0}" != 1 ]] || exit 1
         cp "$ARCHIVE_SCRIPT" "$3"
       fi ;;
     */usr/share/nginx/html/.) cp -R "$APP_SOURCE/." "$3" ;;
   esac ;;
 exec) tar -C "\${CURRENT_APP_SOURCE:-$APP_SOURCE}" -cf - . ;;
 rm|logout|image) ;;
 compose) [[ "$FLIPBASE_IMAGE" == "$EXPECTED_IMAGE" ]] || exit 92; if [[ "$2" == config ]]; then echo "\${CONFIGURED_IMAGE:-$EXPECTED_IMAGE}"; else echo start; fi ;;
 inspect) echo healthy ;;
 *) exit 93 ;;
esac
`,
        { mode: 0o755 },
      );
      await writeFile(
        join(root, 'apply-release-migrations.sh'),
        '#!/bin/bash\nexit "${MIGRATION_STATUS:-0}"\n',
        { mode: 0o755 },
      );
      await writeFile(join(root, 'migration-backup.sh'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
      const appSource = join(root, 'app-source');
      await mkdir(appSource);
      const html = '<html>versioned release</html>';
      const buildId = 'b'.repeat(64);
      await writeFile(join(appSource, 'index.html'), html);
      await writeFile(
        join(appSource, 'pwa-assets.json'),
        JSON.stringify({
          version: 1,
          buildId,
          assets: [{ url: '/index.html', sha256: createHash('sha256').update(html).digest('hex') }],
        }),
      );
      const archiveScript = join(root, 'archive-app-build.py');
      const archiveSource = await readFile(
        new URL('../deploy/archive-app-build.py', import.meta.url),
        'utf8',
      );
      await writeFile(archiveScript, archiveSource);
      const legacyArchiveScript = join(root, 'legacy-archive-app-build.py');
      // Historischer Pfadvertrag: identische Hash-/Pfadprüfung ohne WAV-Freigabe.
      const legacyArchiveSource = archiveSource.replace(
        "json)|'\n        r'/sounds/[\\w-]+\\.wav'",
        "json)'",
      );
      assert.notEqual(legacyArchiveSource, archiveSource);
      await writeFile(legacyArchiveScript, legacyArchiveSource);
      const soundSource = join(root, 'sound-source');
      const soundBuildId = 'c'.repeat(64);
      const soundPath = '/sounds/sale-cash-register.wav';
      const recording = await readFile(
        new URL('../public/sounds/sale-cash-register.wav', import.meta.url),
      );
      const soundManifest = {
        version: 1,
        buildId: soundBuildId,
        assets: [
          { url: '/index.html', sha256: createHash('sha256').update(html).digest('hex') },
          { url: soundPath, sha256: createHash('sha256').update(recording).digest('hex') },
        ],
      };
      await mkdir(join(soundSource, 'sounds'), { recursive: true });
      await writeFile(join(soundSource, 'index.html'), html);
      await writeFile(join(soundSource, soundPath), recording);
      await writeFile(join(soundSource, 'pwa-assets.json'), JSON.stringify(soundManifest));
      const env = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FLIPBASE_DEPLOY_DIR: root,
        FLIPBASE_LANDING_DIR: join(root, 'absent'),
        SSH_ORIGINAL_COMMAND: `release-v1 ${digest}`,
        EXPECTED_IMAGE: image,
        ARCHIVE_SCRIPT: archiveScript,
        APP_SOURCE: appSource,
      };
      const success = await runDeploy(env);
      assert.equal(success.code, 0, success.stderr);
      assert.match(success.stdout, /start/);
      assert.equal(await readFile(join(root, 'app-builds', buildId, 'index.html'), 'utf8'), html);
      const historical = await runDeploy({
        ...env,
        MISSING_ARCHIVER: '1',
        MISSING_CURRENT_ARCHIVER: '1',
      });
      assert.equal(historical.code, 0, historical.stderr);
      assert.match(historical.stdout, /start/);
      const forward = await runDeploy({
        ...env,
        APP_SOURCE: soundSource,
        CURRENT_APP_SOURCE: appSource,
        CURRENT_ARCHIVE_SCRIPT: legacyArchiveScript,
      });
      assert.equal(forward.code, 0, forward.stderr);
      assert.match(forward.stdout, /start/);
      assert.deepEqual(
        await readFile(join(root, 'app-builds', soundBuildId, soundPath)),
        recording,
      );
      await rm(join(root, 'app-builds'), { recursive: true, force: true });
      const rollbackEnvironment = {
        ...env,
        ARCHIVE_SCRIPT: legacyArchiveScript,
        CURRENT_APP_SOURCE: soundSource,
        CURRENT_ARCHIVE_SCRIPT: archiveScript,
      };
      const rollback = await runDeploy(rollbackEnvironment);
      assert.equal(rollback.code, 0, rollback.stderr);
      assert.match(rollback.stdout, /start/);
      assert.equal(await readFile(join(root, 'app-builds', buildId, 'index.html'), 'utf8'), html);
      assert.deepEqual(
        await readFile(join(root, 'app-builds', soundBuildId, soundPath)),
        recording,
      );
      await writeFile(join(soundSource, soundPath), 'corrupted recording');
      const corrupted = await runDeploy(rollbackEnvironment);
      assert.notEqual(corrupted.code, 0);
      assert.doesNotMatch(corrupted.stdout, /start/);
      assert.match(corrupted.stderr, /App-Datei fehlt oder hat falsche Bytes/);
      await writeFile(join(soundSource, soundPath), recording);
      await writeFile(
        join(soundSource, 'pwa-assets.json'),
        JSON.stringify({
          ...soundManifest,
          assets: [
            soundManifest.assets[0],
            { ...soundManifest.assets[1], url: '/sounds/../private.wav' },
          ],
        }),
      );
      const traversal = await runDeploy(rollbackEnvironment);
      assert.notEqual(traversal.code, 0);
      assert.doesNotMatch(traversal.stdout, /start/);
      assert.match(traversal.stderr, /Ungültiger öffentlicher Dateipfad/);
      await writeFile(join(soundSource, 'pwa-assets.json'), JSON.stringify(soundManifest));
      const outdated = await runDeploy({
        ...env,
        CONFIGURED_IMAGE: 'ghcr.io/grischatdev/flipbase:latest',
      });
      assert.notEqual(outdated.code, 0, 'Veraltetes Compose muss vor Migrationen stoppen');
      assert.doesNotMatch(outdated.stdout, /start/);
      const failed = await runDeploy({ ...env, MIGRATION_STATUS: '42' });
      assert.equal(failed.code, 42, failed.stderr);
      assert.doesNotMatch(failed.stdout, /start/);
      for (const command of [
        'release-v1 latest',
        `release-v1 ${digest} extra`,
        '$(touch /tmp/not-allowed)',
        `release-v1 sha256:${'a'.repeat(65)}`,
      ]) {
        assert.equal((await runDeploy({ ...env, SSH_ORIGINAL_COMMAND: command })).code, 2);
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  },
);

function runDeploy(environment) {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', [deployScript], {
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test(
  'meldet einen fehlgeschlagenen Landing-Abgleich als fehlgeschlagenes Deployment',
  {
    skip: process.platform === 'win32' ? 'Die Shell-Fixture benötigt eine POSIX-Umgebung.' : false,
  },
  async () => {
    const fixtureDirectory = await mkdtemp(join(tmpdir(), 'flipbase-deploy-'));
    const deployDirectory = join(fixtureDirectory, 'app');
    const landingDirectory = join(fixtureDirectory, 'landing');
    const binDirectory = join(fixtureDirectory, 'bin');
    const caddyConfig = join(fixtureDirectory, 'Caddyfile');
    const caddyCandidate = 'fixture-caddy-config\n';

    try {
      await Promise.all([mkdir(deployDirectory), mkdir(landingDirectory), mkdir(binDirectory)]);
      await writeFile(caddyConfig, caddyCandidate, 'utf8');
      const dockerFixture = join(binDirectory, 'docker');
      await writeFile(
        dockerFixture,
        `#!/bin/sh
case "$1" in
  login) cat >/dev/null ;;
  compose|logout|image) ;;
  inspect) echo healthy ;;
  cp)
    if [ "$2" = "flipbase-web:/opt/flipbase/Caddyfile" ]; then
      printf '%s' "$CADDY_CANDIDATE" > "$3"
    else
      exit 42
    fi
    ;;
  logs) echo container logs >&2 ;;
esac
`,
        'utf8',
      );
      await chmod(dockerFixture, 0o755);

      const result = await runDeploy({
        ...process.env,
        PATH: `${binDirectory}:${process.env.PATH ?? ''}`,
        SSH_ORIGINAL_COMMAND: 'sha-1234567',
        FLIPBASE_DEPLOY_DIR: deployDirectory,
        FLIPBASE_LANDING_DIR: landingDirectory,
        FLIPBASE_CADDY_CONFIG_PATH: caddyConfig,
        CADDY_CANDIDATE: caddyCandidate,
      });

      assert.equal(result.code, 1);
      assert.match(result.stdout, /flipbase-web ist gesund\./);
      assert.doesNotMatch(result.stdout, /Landingpage synchronisiert\./);
      assert.match(result.stderr, /vorherige Caddy-Konfiguration wieder her/u);
    } finally {
      await rm(fixtureDirectory, { force: true, recursive: true });
    }
  },
);

test(
  'rollt ein separates Sniper-Abbild aus und legt dessen Profil ohne Host-Benutzer an',
  { skip: process.platform === 'win32' },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'flipbase-sniper-deploy-'));
    const bin = join(root, 'bin');
    const log = join(root, 'docker.log');
    await mkdir(bin);
    try {
      const profileLog = join(root, 'profile.log');
      await writeFile(
        join(bin, 'install'),
        `#!/bin/sh
case " $* " in
  *" -o "*|*" -g "*) echo "install: invalid user: '1000'" >&2; exit 1 ;;
esac
exec /usr/bin/install "$@"
`,
        { mode: 0o755 },
      );
      await writeFile(join(bin, 'chown'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$PROFILE_LOG"\n', {
        mode: 0o755,
      });
      await writeFile(
        join(root, 'sniper.env'),
        'SUPABASE_ANON_KEY=public-fixture-key-for-authentication\n',
      );
      await writeFile(join(bin, 'stat'), '#!/bin/sh\necho "${PROFILE_OWNER:-1000:1000:700}"\n', {
        mode: 0o755,
      });
      await writeFile(
        join(bin, 'docker'),
        `#!/bin/bash
echo "$*" >> "$DOCKER_LOG"
case "$1" in
 login) cat >/dev/null ;;
 compose)
   if [[ "$2" == "-f" ]]; then
     [[ "$FLIPBASE_SNIPER_IMAGE" == "$EXPECTED_SNIPER_IMAGE" ]] || exit 90
     if [[ "$4" == config ]]; then echo "\${CONFIGURED_SNIPER_IMAGE:-$EXPECTED_SNIPER_IMAGE}"; fi
   fi
   ;;
 inspect) echo healthy ;;
 cp)
   case "$2" in
     *docker-compose.sniper.yml) printf 'services:\\n  sniper:\\n    image: fixture\\n' > "$3" ;;
     *chromium-seccomp.json) printf '{"defaultAction":"SCMP_ACT_ERRNO"}' > "$3" ;;
     *) exit 92 ;;
   esac
   ;;
 logout|image) ;;
 *) exit 91 ;;
esac
`,
        { mode: 0o755 },
      );
      const result = await runDeploy({
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        FLIPBASE_DEPLOY_DIR: root,
        FLIPBASE_LANDING_DIR: join(root, 'absent'),
        FLIPBASE_SNIPER_COMPOSE_FILE: join(root, 'docker-compose.sniper.yml'),
        SSH_ORIGINAL_COMMAND: 'web sha-1234567 sniper sha-7654321',
        DOCKER_LOG: log,
        EXPECTED_SNIPER_IMAGE: 'ghcr.io/grischatdev/flipbase-sniper:sha-7654321',
        PROFILE_LOG: profileLog,
      });

      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /flipbase-web ist gesund\./);
      assert.match(result.stdout, /flipbase-sniper ist gesund\./);
      assert.equal(await readFile(profileLog, 'utf8'), `1000:1000 ${join(root, 'browser')}\n`);
      const dockerCalls = await readFile(log, 'utf8');
      assert.match(dockerCalls, /compose -f .* pull sniper/);
      assert.match(dockerCalls, /compose -f .* up -d --pull never sniper/);
      const digest = `sha256:${'b'.repeat(64)}`;
      const environment = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        FLIPBASE_DEPLOY_DIR: root,
        FLIPBASE_LANDING_DIR: join(root, 'absent'),
        FLIPBASE_SNIPER_COMPOSE_FILE: join(root, 'docker-compose.sniper.yml'),
        SSH_ORIGINAL_COMMAND: `sniper ${digest}`,
        DOCKER_LOG: log,
        EXPECTED_SNIPER_IMAGE: `ghcr.io/grischatdev/flipbase-sniper@${digest}`,
      };
      const immutable = await runDeploy(environment);
      assert.equal(immutable.code, 0, immutable.stderr);
      await writeFile(log, '');
      const stale = await runDeploy({
        ...environment,
        CONFIGURED_SNIPER_IMAGE: 'ghcr.io/grischatdev/flipbase-sniper:latest',
      });
      assert.notEqual(stale.code, 0);
      assert.doesNotMatch(await readFile(log, 'utf8'), /pull sniper|up .*sniper/);
      for (const command of [
        'sniper latest',
        `sniper sha256:${'b'.repeat(65)}`,
        `sniper ${digest} extra`,
      ])
        assert.equal((await runDeploy({ ...environment, SSH_ORIGINAL_COMMAND: command })).code, 2);
      assert.ok(
        dockerCalls.indexOf('config --quiet') < dockerCalls.indexOf('up -d --pull never sniper'),
      );
      assert.equal(
        await readFile(join(root, 'docker-compose.sniper.yml'), 'utf8'),
        'services:\n  sniper:\n    image: fixture\n',
      );
      assert.equal(
        await readFile(join(root, 'chromium-seccomp.json'), 'utf8'),
        '{"defaultAction":"SCMP_ACT_ERRNO"}',
      );
      await writeFile(join(root, 'sniper.env'), 'SUPABASE_ANON_KEY=""\n');
      await writeFile(log, '');
      const missingKey = await runDeploy({
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        FLIPBASE_DEPLOY_DIR: root,
        FLIPBASE_SNIPER_COMPOSE_FILE: join(root, 'docker-compose.sniper.yml'),
        SSH_ORIGINAL_COMMAND: 'sniper sha-7654321',
        DOCKER_LOG: log,
        EXPECTED_SNIPER_IMAGE: 'ghcr.io/grischatdev/flipbase-sniper:sha-7654321',
      });
      assert.notEqual(missingKey.code, 0);
      assert.match(missingKey.stderr, /SUPABASE_ANON_KEY fehlt/);
      assert.doesNotMatch(await readFile(log, 'utf8'), /up -d/);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  },
);

test('Flipbase-Betriebsmessung prüft Ausfälle, Trends und private Messhistorie', () => {
  const script = fileURLToPath(new URL('./operations-report.test.py', import.meta.url));
  const result = spawnSync(process.env.FLIPBASE_PYTHON ?? 'python3', ['-I', '-B', script], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});

// Wertet .dockerignore wie Docker aus: Die letzte passende Regel für Pfad oder Elternordner gilt;
// ein Doppelstern mit Schrägstrich steht auch für keinen Zwischenordner.
function dockerContextIncludes(rules, path) {
  const escape = (text) => text.replace(/[.+^${}()|[\]\\]/gu, '\\$&');
  const segments = path.split('/');
  const candidates = segments.map((_, index) => segments.slice(0, index + 1).join('/'));
  let included = true;
  for (const line of rules) {
    const rule = line.trim();
    if (!rule || rule.startsWith('#')) continue;
    const exception = rule.startsWith('!');
    const pattern = (exception ? rule.slice(1) : rule).replace(/\/$/u, '');
    const expression = new RegExp(
      `^${pattern
        .split('**/')
        .map((section) =>
          section
            .split('**')
            .map((part) => part.split('*').map(escape).join('[^/]*'))
            .join('.*'),
        )
        .join('(?:.*/)?')}$`,
      'u',
    );
    if (candidates.some((candidate) => expression.test(candidate))) included = exception;
  }
  return included;
}

test('Edge-Function-Paket enthält alle Functionquellen ohne Tests und ist im Docker-Kontext', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const artifact = await mkdtemp(join(tmpdir(), 'flipbase-edge-package-'));
  try {
    execFileSync(
      process.execPath,
      [join(root, 'scripts/package-edge-functions.mjs'), artifact, 'a'.repeat(40)],
      { cwd: root },
    );
    const rules = (await readFile(join(root, '.dockerignore'), 'utf8')).split(/\r?\n/u);
    const manifest = (await readFile(join(artifact, 'manifest.sha256'), 'utf8')).trim().split('\n');
    const files = manifest.map((entry) => entry.slice(66));
    const packagedFiles = new Set(files);
    assert.ok(packagedFiles.has('vinted-brand-search/index.ts'));
    assert.ok(packagedFiles.has('_shared/marketplace-contracts.ts'));
    assert.deepEqual(JSON.parse(await readFile(join(artifact, 'deployment.json'), 'utf8')), {
      commit: 'a'.repeat(40),
    });
    const sources = (await readdir(join(root, 'supabase/functions'), { recursive: true }))
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => /\.(?:[cm]?[jt]s)$/u.test(file) && !/(?:^|\/)\./u.test(file));
    for (const file of sources) {
      const isTest = /\.test\.[cm]?[jt]s$/u.test(file);
      assert.equal(packagedFiles.has(file), !isTest, file);
    }
    for (const entry of manifest) {
      const [hash, file] = [entry.slice(0, 64), entry.slice(66)];
      assert.ok(!/^(?:main|hello)\//u.test(file), `${file} gehört der Supabase-Installation.`);
      const contents = await readFile(join(artifact, 'functions', file));
      assert.equal(createHash('sha256').update(contents).digest('hex'), hash, file);
      assert.deepEqual(contents, await readFile(join(root, 'supabase/functions', file)), file);
      assert.ok(
        dockerContextIncludes(rules, `supabase/functions/${file}`),
        `supabase/functions/${file} fehlt im Docker-Kontext.`,
      );
      if (!/\.[cm]?ts$/u.test(file) || file.endsWith('.d.ts') || file.endsWith('.d.mts')) continue;
      for (const dependency of ts.preProcessFile(contents.toString('utf8'), true, true)
        .importedFiles) {
        if (!dependency.fileName.startsWith('.')) continue;
        const target = posix.join(posix.dirname(file), dependency.fileName);
        const candidates = [
          target,
          target.replace(/\.m?js$/u, '.mts'),
          target.replace(/\.js$/u, '.ts'),
        ];
        assert.ok(
          candidates.some((candidate) => packagedFiles.has(candidate)),
          `${file} importiert ${target}, das im Edge-Function-Paket fehlt.`,
        );
      }
    }
    for (const excluded of [
      'supabase/functions/.env',
      'supabase/functions/vinted-brand-search/handler.test.ts',
    ])
      assert.ok(
        !dockerContextIncludes(rules, excluded),
        `${excluded} gehört nicht in den Kontext.`,
      );
    const image = await readFile(dockerfile, 'utf8');
    assert.match(image, /package-edge-functions\.mjs \/app\/release-edge-functions/u);
    assert.match(image, /release-edge-functions \/opt\/flipbase\/edge-functions/u);
  } finally {
    await rm(artifact, { recursive: true, force: true });
  }
});

test(
  'Digest-Release spiegelt Edge Functions nach den Migrationen und prüft jede Datei',
  { skip: process.platform === 'win32' },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'flipbase-edge-deploy-'));
    const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
    const bin = join(root, 'bin');
    const supabase = join(root, 'supabase');
    const functions = join(supabase, 'volumes', 'functions');
    const artifact = join(root, 'edge-functions');
    const appSource = join(root, 'app-source');
    const log = join(root, 'calls.log');
    const digest = `sha256:${'a'.repeat(64)}`;
    const image = `ghcr.io/grischatdev/flipbase@${digest}`;
    try {
      for (const directory of [bin, appSource]) await mkdir(directory, { recursive: true });
      for (const [file, contents] of [
        ['main/index.ts', 'supabase main router'],
        ['hello/index.ts', 'supabase hello'],
        ['server-only/index.ts', 'operator function'],
        ['vinted-brand-search/index.ts', 'stale release'],
        ['vinted-brand-search/handler.test.ts', 'stale test'],
      ]) {
        await mkdir(join(functions, file, '..'), { recursive: true });
        await writeFile(join(functions, file), contents);
      }
      execFileSync(
        process.execPath,
        [join(repositoryRoot, 'scripts/package-edge-functions.mjs'), artifact, 'a'.repeat(40)],
        { cwd: repositoryRoot },
      );
      const html = '<html>edge function release</html>';
      await writeFile(join(appSource, 'index.html'), html);
      await writeFile(
        join(appSource, 'pwa-assets.json'),
        JSON.stringify({
          version: 1,
          buildId: 'd'.repeat(64),
          assets: [{ url: '/index.html', sha256: createHash('sha256').update(html).digest('hex') }],
        }),
      );
      await writeFile(
        join(root, 'archive-app-build.py'),
        await readFile(new URL('../deploy/archive-app-build.py', import.meta.url)),
      );
      await writeFile(join(root, 'migration-backup.sh'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
      await writeFile(
        join(root, 'apply-release-migrations.sh'),
        '#!/bin/bash\necho "apply migrations" >> "$DOCKER_LOG"\n',
        { mode: 0o755 },
      );
      await writeFile(
        join(bin, 'docker'),
        `#!/bin/bash
case "$1" in
 login) cat >/dev/null ;;
 pull) ;;
 create) echo release-fixture ;;
 cp)
   case "$2" in
     */opt/flipbase/edge-functions) [[ -n "\${EDGE_PACKAGE:-}" ]] || exit 1; cp -a "$EDGE_PACKAGE" "$3" ;;
     */archive-app-build.py) cp "$FLIPBASE_DEPLOY_DIR/archive-app-build.py" "$3" ;;
     */usr/share/nginx/html/.) cp -R "$APP_SOURCE/." "$3" ;;
   esac ;;
 exec)
   if [[ "$2" == flipbase-web ]]; then tar -C "$APP_SOURCE" -cf - .
   else echo "probe $2" >> "$DOCKER_LOG"; fi ;;
 compose)
   echo "compose \${*:2} in $PWD" >> "$DOCKER_LOG"
   if [[ "$PWD" == "$FLIPBASE_SUPABASE_DIRECTORY" ]]; then
     # Wie auf dem Server: Ein geerbtes App-COMPOSE_FILE kennt den Funktionsdienst nicht.
     [[ -z "\${COMPOSE_FILE:-}" ]] || { echo 'no such service: functions' >&2; exit 1; }
     [[ "$*" != *force-recreate* || -z "\${FAIL_RECREATE:-}" ]] || exit 1
   fi
   if [[ "$*" == *"config --images web"* ]]; then echo "$EXPECTED_IMAGE"; fi ;;
 inspect) echo healthy ;;
 rm|logout|image) ;;
 *) exit 93 ;;
esac
`,
        { mode: 0o755 },
      );
      const environment = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        FLIPBASE_DEPLOY_DIR: root,
        FLIPBASE_LANDING_DIR: join(root, 'absent'),
        FLIPBASE_SUPABASE_DIRECTORY: supabase,
        SSH_ORIGINAL_COMMAND: `release-v1 ${digest}`,
        EXPECTED_IMAGE: image,
        EDGE_PACKAGE: artifact,
        APP_SOURCE: appSource,
        DOCKER_LOG: log,
      };
      const recreate = `compose up -d --no-deps --force-recreate functions in ${supabase}`;
      const activeState = join(root, 'edge-functions.active.sha256');

      // Ein abgebrochener Neustart darf beim nächsten Lauf nicht als „aktuell“ gelten.
      const interrupted = await runDeploy({ ...environment, FAIL_RECREATE: '1' });
      assert.notEqual(interrupted.code, 0);
      assert.ok(!existsSync(activeState));
      assert.doesNotMatch(await readFile(log, 'utf8'), /up -d --pull never web/u);
      await writeFile(log, '');

      const first = await runDeploy(environment);
      assert.equal(first.code, 0, first.stderr);
      assert.match(first.stdout, /Edge Functions aktualisiert und erreichbar/u);
      assert.equal(
        (await readFile(activeState, 'utf8')).trim(),
        createHash('sha256')
          .update(await readFile(join(artifact, 'manifest.sha256')))
          .digest('hex'),
      );
      assert.equal(
        await readFile(join(functions, 'vinted-brand-search/index.ts'), 'utf8'),
        await readFile(
          join(repositoryRoot, 'supabase/functions/vinted-brand-search/index.ts'),
          'utf8',
        ),
      );
      assert.ok(!existsSync(join(functions, 'vinted-brand-search/handler.test.ts')));
      assert.equal(
        await readFile(join(functions, 'main/index.ts'), 'utf8'),
        'supabase main router',
      );
      assert.equal(await readFile(join(functions, 'hello/index.ts'), 'utf8'), 'supabase hello');
      assert.equal(
        await readFile(join(functions, 'server-only/index.ts'), 'utf8'),
        'operator function',
      );
      let calls = await readFile(log, 'utf8');
      assert.ok(calls.indexOf('apply migrations') < calls.indexOf(recreate), calls);
      assert.ok(calls.indexOf(recreate) < calls.indexOf('probe flipbase-push-gateway'), calls);
      assert.ok(
        calls.indexOf('probe flipbase-push-gateway') < calls.indexOf('up -d --pull never web'),
      );

      await writeFile(log, '');
      const unchanged = await runDeploy(environment);
      assert.equal(unchanged.code, 0, unchanged.stderr);
      assert.match(unchanged.stdout, /Edge Functions sind bereits aktuell/u);
      calls = await readFile(log, 'utf8');
      assert.doesNotMatch(calls, /force-recreate/u);
      assert.match(calls, /up -d --pull never web/u);

      await writeFile(log, '');
      const historical = await runDeploy({ ...environment, EDGE_PACKAGE: '' });
      assert.equal(historical.code, 0, historical.stderr);
      assert.match(historical.stdout, /Release ohne Edge-Function-Paket/u);
      assert.doesNotMatch(await readFile(log, 'utf8'), /force-recreate/u);

      const brandSearch = join(artifact, 'functions/vinted-brand-search/index.ts');
      const original = await readFile(brandSearch);
      await writeFile(brandSearch, 'tampered');
      await writeFile(log, '');
      const tampered = await runDeploy(environment);
      assert.notEqual(tampered.code, 0);
      assert.match(tampered.stderr, /Edge-Function-Paket ist beschaedigt/u);
      assert.doesNotMatch(await readFile(log, 'utf8'), /up -d/u);
      await writeFile(brandSearch, original);

      await mkdir(join(artifact, 'functions/vinted-brand-search/extra'));
      await writeFile(join(artifact, 'functions/vinted-brand-search/extra/unlisted.ts'), 'x');
      const unlisted = await runDeploy(environment);
      assert.notEqual(unlisted.code, 0);
      assert.match(unlisted.stderr, /ungepruefte Dateien/u);
      await rm(join(artifact, 'functions/vinted-brand-search/extra'), { recursive: true });

      const reserved = join(root, 'reserved-package');
      await mkdir(join(reserved, 'functions/main'), { recursive: true });
      await writeFile(join(reserved, 'functions/main/index.ts'), 'replacement router');
      await writeFile(
        join(reserved, 'manifest.sha256'),
        `${createHash('sha256').update('replacement router').digest('hex')}  main/index.ts\n`,
      );
      const replacedRouter = await runDeploy({ ...environment, EDGE_PACKAGE: reserved });
      assert.notEqual(replacedRouter.code, 0);
      assert.match(replacedRouter.stderr, /Ungueltiger Functionordner/u);
      assert.equal(
        await readFile(join(functions, 'main/index.ts'), 'utf8'),
        'supabase main router',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
