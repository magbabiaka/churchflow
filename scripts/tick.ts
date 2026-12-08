// Run the scheduler once from the command line: npm run tick
import { tick } from "../src/lib/scheduler";
import { db } from "../src/lib/db";
tick().then((r) => console.log(JSON.stringify(r, null, 2))).finally(() => db.$disconnect());
