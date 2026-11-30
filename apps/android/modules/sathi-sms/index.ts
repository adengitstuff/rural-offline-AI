// JS side of the local native module (Android only). In Expo Go or on iOS the
// module is missing; `SathiSms` is then null and the app explains why.

import { NativeModule, requireOptionalNativeModule } from "expo";

export interface IncomingSms {
  from: string;
  body: string;
  timestamp: number;
}

type Events = {
  onSms: (sms: IncomingSms) => void;
};

declare class SathiSmsModule extends NativeModule<Events> {
  send(to: string, body: string): Promise<number>;
  hasPermissions(): Promise<boolean>;
}

export const SathiSms = requireOptionalNativeModule<SathiSmsModule>("SathiSms");
