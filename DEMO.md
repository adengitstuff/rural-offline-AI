# 3-minute demo script

Screen layout: desktop Chrome with the asking app (`localhost:5173`) on the left, the iPhone helper mirrored (QuickTime) on the right, and the tower log small at the bottom.

| Time | Show | Say (roughly) |
|---|---|---|
| 0:00–0:15 | The search bar, **● Online** | "Billions of people have a phone but not reliable internet. Aiyo answers anyway: on the device, online, or by text." |
| 0:15–0:35 | Ask "Why is the sky blue?" → *Answered on this device*. Tap **Ask online** → a deeper answer | "Gemini Nano answers instantly and for free. Online, one tap gets the big model, and there's a per-hour limit." |
| 0:35–1:20 | Tap **● Online → Simulate offline**. Ask "My goat stopped eating since yesterday. This is Sam from Riverside farm". Nano hands off; "Sending a text… Retrieving information from a receiver…". The iPhone buzzes, tap → the card runs: *Removing personal details → Asking Gemini → Fitting it to a few texts* → *Texted back · 2 texts*. Open **How this was answered**: what the cloud saw (no name, no farm) | "With no internet, the question leaves as a text. A helper's phone answers it: personal details are stripped on the device, Gemini answers the clean question, and the device fits it back into texts. The helper never sees a number." |
| 1:20–1:35 | Back on the left: "Receiving answer 1/2… 2/2" → answer, *From a helper by text*. Settings → **Texts sent and received** | "Real text-message frames, numbered and reassembled. On Android they're real SMS." |
| 1:35–2:30 | **Education**: "How many tens make a hundred?" → tutor reply + drawing. Tap **Sync with teacher** (still offline) → "Syncing by text · 2/3" → **Teacher's plan** (focus, examples, check question) → the tutor continues with the plan | "The tutor runs on the device and draws with Three.js. Nothing calls the big model until the learner asks. Then a master teacher in the cloud sends a plan for the next hour, by text if needed." |
| 2:30–2:50 | Helper: **Online / Local only**; Settings → add Maria (paused) to Family first, ask again → it moves on instantly | "Helpers choose whether anything leaves their phone. Family comes first, and real-world failure is routed around." |
| 2:50–3:00 | README criteria | "Firebase AI Logic hybrid across two people's devices, App Check, Realtime Database, open source." |

## Judging criteria → where it shows

- **Technological implementation:** AI Logic used in three modes, each chosen for a reason, with `inferenceSource` per step. Also: App Check; database rules that hide numbers; one relay codebase for the tower and Cloud Functions; Chrome's Language Detector; 57 tests.
- **Design:** search-bar simplicity, online/offline as the core design idea, per-hour limits where they matter, notifications so helpers can pocket the phone, failure states (hang tight, retry, the canvas "Something errored → Retry").
- **Potential impact:** works with texts alone, costs are capped, Medicine answers lead with danger signs; everything shown runs.
- **Quality of the idea:** hybrid inference split across *two people's* devices, and a cloud teacher steering an on-device tutor, over SMS when needed.
