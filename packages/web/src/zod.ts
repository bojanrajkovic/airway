import { z } from "zod";

// Zod checks for eval support by calling `Function`. The CSP blocks that call and reports it.
z.config({ jitless: true });
