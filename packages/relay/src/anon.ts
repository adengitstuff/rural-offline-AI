// Phone number → anonymous id, with a secret only the relay knows.

import { createHmac } from "node:crypto";
import { formatAnonId } from "../../core/src";

export function anonymizer(secret: string) {
  if (!secret || secret.length < 16) {
    throw new Error("ANON_SECRET must be at least 16 characters (run: openssl rand -hex 16)");
  }
  return (phone: string) => {
    const digits = phone.replace(/\D/g, "");
    return formatAnonId(createHmac("sha256", secret).update(digits).digest());
  };
}
