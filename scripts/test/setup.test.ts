import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { parseFirebaseConfig } from "../setup.mjs";

describe("setup", () => {
  it("reads the Firebase console snippet", () => {
    const snippet = `const firebaseConfig = {
  apiKey: "AIzaSyA-123",
  authDomain: "sathi-demo.firebaseapp.com",
  databaseURL: "https://sathi-demo-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "sathi-demo",
  storageBucket: "sathi-demo.firebasestorage.app",
  messagingSenderId: "1234",
  appId: "1:1234:web:abcd"
};`;
    expect(parseFirebaseConfig(snippet)).toEqual({
      apiKey: "AIzaSyA-123",
      authDomain: "sathi-demo.firebaseapp.com",
      databaseURL: "https://sathi-demo-default-rtdb.asia-southeast1.firebasedatabase.app",
      projectId: "sathi-demo",
      storageBucket: "sathi-demo.firebasestorage.app",
      messagingSenderId: "1234",
      appId: "1:1234:web:abcd",
    });
  });
});
