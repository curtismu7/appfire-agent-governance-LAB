// The lab's display title: the page <title> (vite.config.js fills index.html's %LAB_TITLE%) and the header. The server's data.js TITLE is the same words.
// The airline's short name comes from the shared brand file, never typed here.
import { AIRLINE } from "./brand/airlineBrand.js";

export const LAB_TITLE = `${AIRLINE.shortName} Agent Governance Demo Lab`;
