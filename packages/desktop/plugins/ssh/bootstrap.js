// Remote CLI discovery and startup for the SSH plugin's app half (`bootstrap.ts`).
// Runs sequentially per connection attempt: connects to any running remote service first, then
// tries starting an already-installed CLI.

const command = require("./command");

// OpenSSH exits 255 on transport/auth drops and forwards the remote command's exit status
// otherwise. Only non-255 exit codes classify as `service` failures; exit 255 and missing
// exit codes always remain `connection` failures with their sanitized detail preserved.
function serviceOrConnectionFailure(res) {
    if (res.failure.code === "ssh-missing") {
        return res.failure;
    }
    if (res.exitCode === 255 || res.exitCode === null || res.exitCode === undefined) {
        return command.failure("connection", res.failure.detail);
    }
    return command.failure("service", res.failure.detail);
}

module.exports = function createBootstrap(deps) {
    const { ssh, tunnel, fail } = deps;

    // `bootstrap.ts`: connect to any running remote service regardless of version, else start the
    // CLI the host already has. It never installs one: Quati publishes no npm packages, so anyone
    // could take the `@quati` names there and run their code on the host.
    return async function bootstrap(attempt, target) {
        const args = command.sshArgs(target);
        args.push(target.host, "sh -l -s");
        const found = await ssh(attempt, args, command.discoverScript(), 600);
        if (!found) {
            return;
        }
        if (!found.ok) {
            fail(attempt, found.failure);
            return;
        }
        const r = command.parseRegistration(found.stdout);
        if (r) {
            await tunnel(attempt, target, r.url, r.password);
            return;
        }
        let lastServiceDetail = "";
        const discoveredCli = command.parseCli(found.stdout);
        if (discoveredCli) {
            const startedExisting = await ssh(attempt, args, command.startCliScript(discoveredCli), 600);
            if (!startedExisting) {
                return;
            }
            if (startedExisting.ok) {
                const registration = command.parseRegistration(startedExisting.stdout);
                if (registration) {
                    await tunnel(attempt, target, registration.url, registration.password);
                    return;
                }
                const detail = command.failureDetail(0, startedExisting.stdout || "", startedExisting.stderr || "");
                if (command.isPortInUse(detail)) {
                    fail(attempt, command.failure("service", detail));
                    return;
                }
                lastServiceDetail = command.diagnosticDetail(detail) || "";
            } else {
                const existingFailure = serviceOrConnectionFailure(startedExisting);
                if (existingFailure.code === "ssh-missing" || existingFailure.code === "connection") {
                    fail(attempt, existingFailure);
                    return;
                }
                if (command.isPortInUse(startedExisting.failure.detail)) {
                    fail(attempt, command.failure("service", startedExisting.failure.detail));
                    return;
                }
                lastServiceDetail = startedExisting.failure.detail || "";
            }
        }
        fail(attempt, command.failure(discoveredCli ? "service" : "unpublished", lastServiceDetail));
    };
};
