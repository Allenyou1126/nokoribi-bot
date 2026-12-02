import { cp, rm } from "node:fs/promises";
import path from "node:path";

const serverDir = path.resolve(import.meta.dirname, "..");
const dashboardDist = path.resolve(serverDir, "../dashboard/dist");
const target = path.join(serverDir, "dist", "public");

await rm(target, { recursive: true, force: true });

try {
    await cp(dashboardDist, target, { recursive: true });
    console.log(`Copied dashboard build to ${target}`);
} catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        console.warn(
            `Dashboard build not found at ${dashboardDist}, server will run without static files`
        );
    } else {
        throw error;
    }
}
