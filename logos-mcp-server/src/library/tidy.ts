// Started when a client leaves in the middle of a read, because it can end the server before Logos is as it was.
import { writerDir } from "../writer/settings.js";
import { createReader } from "./reader.js";

await createReader(writerDir()).tidy().catch(() => {});
