import { Template } from "e2b";
import { required } from "../src/lib/config.ts";

const template = Template().fromNodeImage("24");
const built = await Template.build(template, "woz-node24", { apiKey: required("E2B_API_KEY") });
console.log(`E2B_TEMPLATE=${built.templateId}`);
