import { z } from "zod";
import type { BrowserCommandAction } from "../shared/protocol.js";

const jsonPrimitive = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type JsonPrimitive = z.infer<typeof jsonPrimitive>;
type Json = JsonPrimitive | Json[] | { [key: string]: Json };
const jsonValue: z.ZodType<Json> = z.lazy(() =>
  z.union([jsonPrimitive, z.array(jsonValue), z.record(jsonValue)])
);

const commandActionSchema = z.enum([
  "tabs.list",
  "tabs.create",
  "tabs.activate",
  "tabs.close",
  "page.navigate",
  "page.back",
  "page.forward",
  "page.reload",
  "page.snapshot",
  "page.click",
  "page.fill",
  "page.scroll",
  "page.drag",
  "page.key"
]) satisfies z.ZodType<BrowserCommandAction>;

export const commandSchema = z.object({
  action: commandActionSchema,
  tabId: z.number().int().positive().optional(),
  payload: z.record(jsonValue).optional()
});

export const tabIdParamsSchema = z.object({
  tabId: z.coerce.number().int().positive()
});

export const navigateBodySchema = z.object({
  url: z.string().url()
});

export const createTabBodySchema = z.object({
  url: z.string().url().optional(),
  active: z.boolean().optional()
});

export const clickBodySchema = z
  .object({
    selector: z.string().min(1).optional(),
    elementId: z.string().min(1).optional(),
    text: z.string().min(1).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    button: z.enum(["left", "middle", "right"]).optional()
  })
  .refine((body) => body.selector || body.elementId || body.text || (body.x !== undefined && body.y !== undefined), {
    message: "Provide selector, elementId, text, or x/y coordinates."
  });

export const fillBodySchema = z
  .object({
    selector: z.string().min(1).optional(),
    elementId: z.string().min(1).optional(),
    value: z.string()
  })
  .refine((body) => body.selector || body.elementId, {
    message: "Provide selector or elementId."
  });

export const scrollBodySchema = z.object({
  selector: z.string().min(1).optional(),
  x: z.number().default(0),
  y: z.number().default(600),
  behavior: z.enum(["auto", "smooth"]).default("auto")
});

export const dragBodySchema = z.object({
  fromSelector: z.string().min(1).optional(),
  fromElementId: z.string().min(1).optional(),
  toSelector: z.string().min(1).optional(),
  toElementId: z.string().min(1).optional(),
  fromX: z.number().optional(),
  fromY: z.number().optional(),
  toX: z.number().optional(),
  toY: z.number().optional()
});

export const keyBodySchema = z.object({
  key: z.string().min(1).optional(),
  text: z.string().min(1).optional()
});
