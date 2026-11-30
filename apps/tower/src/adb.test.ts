import { describe, expect, it } from "vitest";
import { parseLogLine } from "./adb";

describe("tower log parsing", () => {
  it("decodes the line the Android module writes", () => {
    const body = "S1|q|k3f9|ag|Gandaki|My yak won't eat — याक";
    const line = `OUT\t+15550100\t${Buffer.from(body, "utf8").toString("base64")}`;
    expect(parseLogLine(line)).toEqual({ to: "+15550100", body });
  });

  it("ignores other log lines", () => {
    expect(parseLogLine("--------- beginning of main")).toBeNull();
    expect(parseLogLine("I/SathiSms( 123): something else")).toBeNull();
  });

  it("tolerates logcat prefixes", () => {
    const line = `I SathiSms: OUT\t5550100\t${Buffer.from("hi").toString("base64")}`;
    expect(parseLogLine(line)).toEqual({ to: "5550100", body: "hi" });
  });
});
