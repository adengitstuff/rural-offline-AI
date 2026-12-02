# Aiyo — AI inference that can reach rural, offline people.

Millions of people in developing areas today have smartphones but no reliable internet. This is becoming the new norm in rural areas. Households might have smartphones, and low-cost devices might reach hundreds of thousands of people in developing nations. However, millions of people are still offline, face unreliable internet or power grids, or otherwise don't have access to the internet at all, despite having their smartphone in-hand. Aiyo answers their questions anyway.

<img width="567" height="918" alt="ANDROID - 1" src="https://github.com/user-attachments/assets/d78da06c-692c-44c8-8f34-357634ad52aa" />

<img width="1901" height="1035" alt="2" src="https://github.com/user-attachments/assets/109db9e0-f228-4a2f-a0ed-e0b196f1383c" />

<img width="1917" height="1069" alt="3 5 - education - lessons - DOWNLOADING" src="https://github.com/user-attachments/assets/a99768e5-6195-4e3c-b5e9-2078aaf3f287" />

- **On the device first.** Gemini Nano answers right away, for free, with no internet.
- **Online when it can.** If Nano can't answer, the question goes to Gemini in the cloud. That includes a language Nano doesn't handle, current facts, or a professional's judgement.
- **By text when it can't.** With no internet, the question leaves as an ordinary text message. It reaches a **helper** whose phone is online. Their device removes personal details, asks the cloud model, and fits the answer back into a few texts.

A learner's offline device can also run a **Gemini Nano tutor** that draws what it explains. When the learner taps **Sync with teacher**, a cloud "master teacher" sends back a plan for the next hour, directly or by text.

```
 Asking device                     Relay                       Helper's phone
 ┌────────────────────────┐  text  ┌───────────────┐   DB   ┌──────────────────────────────┐
 │ Nano answers locally   │ ─────▶ │ tower script  │ ─────▶ │ remove personal details (dev)│
 │ online → Gemini        │        │ (or Twilio)   │        │ answer          (cloud)      │
 │ offline → text helper  │ ◀───── │ keeps numbers │ ◀───── │ fit to texts    (device)     │
 └────────────────────────┘  texts └───────────────┘  reply └──────────────────────────────┘
```

## The router (the heart of it)

Asker preference, importance, friends and helper capacity decide who answers each question and whether it runs on a device or in the cloud. One page: **[ROUTER.md](ROUTER.md)**.

## Design principles

- **Online or offline is a fact, not a setting.** The app shows the real connection. A demo switch can simulate offline.
- **Limits per hour, shown where they matter:** texts when offline, online answers when online.
- **Nothing calls the big model behind your back.** The tutor stays on the device until you press *Sync with teacher*.
- **Helpers choose Online or Local only.** Local only means the whole answer is written on the device.
- **Phone in your pocket.** Helpers get a notification and one tap answers.

## What's in the box

| Path | What it is |
|---|---|
| `apps/web` | One web app, two front doors. **`#/`** is the asking app: a search bar, and Education with canvas + tutor on devices with Nano. **`#/help`** is the helper app, made for an iPhone home screen. |
| `apps/tower` | The relay on your laptop. It runs the **virtual text network** (browsers stand in for phones), the optional Android emulator radio, and helper notifications. |
| `apps/android` | The same asking app as an Expo dev build that sends and receives **real SMS** (native module). |
| `apps/functions` | The production relay for real phones: Twilio webhook, delivery and sweep, as Cloud Functions. |
| `packages/core` | Pure TypeScript shared by everything: SMS encoding, the `S1\|…` protocol, routing, the sender state machine (failover, reassembly), budgets, all prompts. |
| `packages/relay` | Privacy, routing, failover and delivery. The same code runs in the tower and in Cloud Functions. |

## Hybrid inference: where each step runs

| Step | Mode |
|---|---|
| Asking device: first answer (+ topic, or hand-off) | `ONLY_ON_DEVICE` (Gemini Nano) |
| Asking device: "Ask online" / unfamiliar language | `ONLY_IN_CLOUD` |
| Helper: remove personal details | `PREFER_ON_DEVICE` |
| Helper: answer / teacher plan | `ONLY_IN_CLOUD` |
| Helper: fit to SMS with the private profile | `PREFER_ON_DEVICE` |
| Helper in Local only mode: whole answer | `ONLY_ON_DEVICE` |
| Tutor turns + Three.js drawings, "note to the teacher" | `ONLY_ON_DEVICE` |

`response.inferenceSource` is recorded for every helper step and shown under *How this was answered*. Chrome's Language Detector routes questions in languages Nano isn't documented for (en, es, ja, de, fr) straight online, or to a helper by text.

## Privacy

- Phone numbers exist only on the asking device and in the relay (`/routes`, `/private` cannot be read by clients; see `database.rules.json`).
- Helpers see an anonymous id: an HMAC of the number with a server secret.
- A helper's own number (so family can reach them) is write-only.
- The learner profile is filed by the relay under the anonymous id and holds no identity.

## The SMS protocol

```
S1|q|<cid>|<topic>[+p]|<region|->|<question>      ask   (ag md ed tr; +p = lesson plan)
S1|a|<cid>|<i>/<n>|<chunk>                          answer part, each fits ONE SMS
S1|x|<cid>|<wait|paused|limit|ack>|<note>           control
```
GSM-7 vs UCS-2 and GSM extension characters (the `|` costs 2 slots) are counted exactly. Phones without the app get plain-text replies.

## Run it

**→ [RUNBOOK.md](RUNBOOK.md)** gets you to a working demo in about 30 minutes, free plan, no phone needed.

```bash
npm run install:all && npm run setup && npm run deploy:rules
npm run tower        # the relay
npm run web          # asking app at /, helper at /#/help
```

Also: `npm run check` runs every test, typecheck and build; [DEMO.md](DEMO.md) is a 3-minute video script; [PORTING.md](PORTING.md) is a prompt for a native iOS helper.

## Status

Tested in the build environment:
- 95 unit tests;
- every screen driven in headless Chrome with an in-memory relay and helper;
- the functions, tower and Android code typecheck and build;
- the Android native module autolinks.

Not tested there (no Firebase project, phones or GPU): live Firebase / AI Logic / App Check, Gemini Nano in real Chrome, iPhone notifications, the Kotlin SMS module, the live Twilio webhook. RUNBOOK.md ends with a checklist.

## License

Apache-2.0
