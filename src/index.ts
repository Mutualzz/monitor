import { runMaintenanceCommand } from "./maintenance.ts";
import { startService } from "./service.ts";

const [command, ...args] = process.argv.slice(2);

if (command === "maintenance") process.exit(runMaintenanceCommand(args));
else startService();
