import { useEffect, useState } from "react";
import { BRAND } from "@core";
import { SetupNotice } from "./components/ui";
import { isConfigured } from "./lib/firebase";
import { Help } from "./pages/Help";
import { Sender } from "./pages/Sender";

// Two apps in one site:  #/      the person asking (Ask + Education)
//                        #/help  the helper (made for an iPhone home screen)

function useHashPath(): string {
  const read = () => window.location.hash.replace(/^#/, "") || "/";
  const [path, setPath] = useState(read);
  useEffect(() => {
    const on = () => setPath(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return path;
}

export function App() {
  const path = useHashPath();
  const helper = path === "/help" || path === "/receive";
  useEffect(() => {
    document.title = helper ? `${BRAND.name} Helper` : BRAND.name;
  }, [helper]);

  if (!isConfigured)
    return (
      <div className="page narrow">
        <SetupNotice />
      </div>
    );
  return helper ? <Help /> : <Sender />;
}
