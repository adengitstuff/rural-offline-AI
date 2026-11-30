# The router: hybrid inference across a network

Firebase AI Logic lets one app *prefer the device* or *prefer the cloud*. Aiyo applies the same idea to a whole network of people's devices, and makes **importance** the thing that decides.

```
asker       Local (fastest answer)  or  Online (willing to wait for the cloud)
  │  S1|q|k3f9|ag+o|-|…             ← the choice rides inside the text
network     packages/core/src/ranker.ts — who answers, and on device or in cloud
  │  + "cloud helpers available: N"
node        its Gemini Nano first asks: is this IMPORTANT?
  │
reply       S1|a|k3f9|1/2/c|…        ← d device · c cloud · u unsure
```

## The rules (each one is a test in `packages/core/test/ranker.test.ts`)

1. **Important beats preference.** Health, life, injury, a sick child or animal, danger: these go to the cloud whenever *any* cloud helper exists, even if the asker chose Local.
2. **Emergencies never wait.** Important, with no cloud helper anywhere, means a device answers *now*, flagged **unsure**. The answer begins "This may be serious. Get help in person now."
3. **Online is patience.** It waits up to 5 minutes for a cloud helper (the relay re-checks every sweep: every 10 s on the tower, every minute on Cloud Functions), then falls back to a device. A question nobody can take expires at 10 minutes, and the asker gets a "nobody could answer in time" text.
4. **Nobody gets work they can't do.** Every helper advertises what it can do:
   - an on-device model (yes/no, detected);
   - online answers it's willing to send per day;
   - texts per day;
   - "Limit texts": ticked means short replies only.
5. **Friends-only helpers** only hear from people who added them.
6. **The order among capable helpers:**
   1. friend (accepted, then pending)
   2. preference (devices first, for Local)
   3. long replies, when the asker asked for one
   4. place
   5. topic
   6. freshness
   7. capacity
   8. id, so the same inputs always give the same answer

## Limit texts (per question)

"Limit texts" is ticked by default. The answer aims for 1 text and never goes past 2: for people on a budget.

Untick it, and the asker gets real answers, up to 5 texts: "If your goat has been sick for 4 days…". The router prefers helpers who send long replies. If none can, the answer comes back short and marked `s` (`S1|a|…|1/2/cs|`), so the app can say "a shorter answer — no helper could send a long one right now."

Where texting is unlimited for a small monthly fee, that turns free AI from a toy into something genuinely useful.

## Importance, at the node

The first device that has a model checks importance before answering anything (`importancePrompt`: explicit rules, "if unsure, yes"). Then `decideOnNode`:

- **Assigned to the cloud:** answer in the cloud → **c**
- **Not important:** answer on the device → **d**
- **Important, and this node has cloud answers left:** take it online itself → **c**
- **Important, and other cloud helpers exist:** politely refuse (status `escalate`). The relay re-routes it to a cloud helper.
- **Important, no cloud anywhere:** answer on the device, flagged → **u**

If the cloud helper disappears between the refusal and the re-route, the question goes back to the device with `forceLocal`, which means "answer it, flagged unsure". It never bounces forever.

## Friends

- The asker adds a name and number. The app texts the central number `S1|f|<cid>|<number>|<name>`.
- The relay links the two if that number belongs to a helper.
- The helper sees "Jiwan added you as a friend" on that person's next question, and can accept (`/accepted/<helper>/<anon>`).
- Friends come first in line, and see the asker's name.
