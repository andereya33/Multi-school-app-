# School App: Set up GitHub Actions secrets and variables

How to configure a new GitHub repository so its Actions can build and deploy School App. Written 13 December 2026 for the repo andereya33/Multi-school-app-. Follow it top to bottom the next time you move or re-create the repo.

## 1. What you are setting up

The workflows in `.github/workflows` build the Android and Windows apps and deploy the Worker (Cloudflare) and the Firestore rules (Firebase). They read **9 secrets** and **1 variable**. Nothing in the workflows is tied to a particular GitHub account or repo name, so they run unchanged in a new repo.

| Name | Type | Where the value comes from |
|---|---|---|
| CLOUDFLARE_ACCOUNT_ID | Secret | Cloudflare dashboard, Workers & Pages (shown on the right) |
| CLOUDFLARE_EMAIL | Secret | The email you sign in to Cloudflare with |
| CLOUDFLARE_API_KEY | Secret | Cloudflare, My Profile, API Tokens, Global API Key, View |
| FIREBASE_SERVICE_ACCOUNT | Secret | Firebase console, new private key (a JSON file) |
| ACCESS_CODE_KEY | Secret | Your existing value, or a new random one (see the warning below) |
| ANDROID_KEYSTORE_BASE64 | Secret | Your upload-keystore.jks file, encoded |
| ANDROID_KEYSTORE_PASSWORD | Secret | storePassword in android\key.properties |
| ANDROID_KEY_PASSWORD | Secret | keyPassword in android\key.properties |
| ANDROID_KEY_ALIAS | Secret | keyAlias in android\key.properties (upload) |
| STORAGE_URL | Variable | Your Worker address, for example https://multi-school-app.andereya8.workers.dev |

A tenth secret, STUDENT_PIN_KEY, is **not** stored in GitHub. It lives only on the Worker (section 4).

GitHub and Cloudflare never show a saved secret again, so you cannot copy secrets from the old repo. Re-collect each value from its source, as below.

## 2. Where to add them

1. Open the repo on GitHub and go to **Settings**.
2. Choose **Secrets and variables**, then **Actions**.
3. On the **Secrets** tab, tap **New repository secret**. Type the name exactly as written, paste the value, and tap **Add secret**.
4. To change a saved secret later, tap the pencil next to it and paste the new value.
5. Also check **Settings, Actions, General**: actions must be allowed to run.

## 3. Get each value

### CLOUDFLARE_ACCOUNT_ID
1. Sign in at dash.cloudflare.com and open **Workers & Pages**.
2. Copy the **Account ID** on the right.

### CLOUDFLARE_EMAIL
The email address you use to sign in to Cloudflare.

### CLOUDFLARE_API_KEY
1. In Cloudflare, tap your profile, then **My Profile**, then **API Tokens**.
2. Under **API Keys**, find **Global API Key** and tap **View**.
3. Enter your password and copy the key. It is the Global key, not an API Token.

This value can be read again at any time, so it never needs to be regenerated.

### FIREBASE_SERVICE_ACCOUNT
1. In Firebase console, open project mult-school-app-1, then **Project settings**, then **Service accounts**.
2. Tap **Generate new private key**, then **Generate key**. A .json file downloads.
3. Open it in Notepad, copy **all** of it, and paste it as the secret value.
4. Once the new repo works, delete the old key in the same Firebase page.

### ACCESS_CODE_KEY
**Do not change this casually.** It signs staff access codes and device hashes, so a new value logs out enrolled staff devices and invalidates codes already issued. Every deploy copies the GitHub value onto the Worker, so a changed value takes effect on the next successful deploy.

1. Use your old value if you saved it (password manager, notes file).
2. Only if it is lost, create a new one by running this single line in PowerShell, copying all of it:

`$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard`

3. It prints nothing; the value is on your clipboard. Paste it into the secret straight away, and keep a private copy.

Common mistake: starting the line at `New-Object` and leaving out `$b = `. That gives a "Value cannot be null" error.

### ANDROID_KEYSTORE_BASE64
This is your signing file, upload-keystore.jks, encoded as text. Use the **full path** to the file:

`[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\Users\Andrew\Multi-school-app-\android\upload-keystore.jks")) | Set-Clipboard`

A relative path such as `upload-keystore.jks` fails even after `cd android`, because PowerShell's cd does not change the folder that .NET uses. Paste immediately; anything else you copy replaces it.

### ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_PASSWORD, ANDROID_KEY_ALIAS
Open `android\key.properties` in VS Code. Copy only what follows the = sign, with no spaces:

- storePassword is the value for ANDROID_KEYSTORE_PASSWORD.
- keyPassword is the value for ANDROID_KEY_PASSWORD.
- keyAlias is the value for ANDROID_KEY_ALIAS.

If you do not have key.properties, you can test a password against the file with `keytool -list -v -keystore upload-keystore.jks`. A wrong password is just rejected.

### The variable: STORAGE_URL
1. On the same page, open the **Variables** tab, then **New repository variable**.
2. Name: STORAGE_URL. Value: your Worker address (the one wrangler prints when it deploys).
3. It is a variable, not a secret. The Android and Windows builds read it.

## 4. STUDENT_PIN_KEY (Worker only)

The student sign-in code needs this secret on the Worker. Without it, claiming a number or setting a PIN fails with "This service is unavailable". No workflow sets it.

1. In PowerShell, in the worker folder, run the ACCESS_CODE_KEY command above to put a random value on the clipboard.
2. Run `npx wrangler secret put STUDENT_PIN_KEY` and paste when asked (the text is hidden).
3. Run `npx wrangler secret list`. It should show ACCESS_CODE_KEY, FIREBASE_SERVICE_ACCOUNT and STUDENT_PIN_KEY.
4. Keep a private copy. Never replace it later: every student's PIN is checked against this key, so a new value makes all PINs stop working.

## 5. Run it and check

1. Open the repo's **Actions** tab. Open the latest run and choose **Re-run all jobs**, or run a workflow by hand with **Run workflow**. A push to main also starts the builds and deploys.
2. The deploy workflows have a **Check secrets** step that stops with a clear message if a Cloudflare, Firebase or ACCESS_CODE_KEY secret is empty.
3. The Android build stops with "Missing ANDROID_..." if one of the four signing secrets is missing.
4. A green tick on **Deploy storage Worker** and **Deploy Firebase** means both deploys finished.

## 6. If something fails

| Symptom | Likely cause and fix |
|---|---|
| A job fails after 2 seconds with a payments message | Billing or spending limit on the GitHub account. Check Settings, Billing. The code is not at fault. |
| "Secret X is empty or missing" | That secret was not saved, or its name has a typo. Re-add it. |
| "Missing ANDROID_..." | One of the four Android secrets is missing. |
| Signing step fails | A password has a typo or trailing space. |
| git push gives 403 | Windows remembered another GitHub account. Remove the git:https://github.com entries in Credential Manager, then push again. |
| 'wrangler' is not recognized | Run `npm install` (or `npm ci`) in the worker folder. A fresh clone has no node_modules. |
| Cannot find module in node_modules | A damaged install. Run `npm ci` again with a steady connection. |
| One Worker test fails with ECONNRESET ("refuses files over the limit") | A Windows-only network quirk in that test, not a bug. CI runs on Linux. |
| wrangler login needed again | The Cloudflare login is stored per PC. Run `npx wrangler login`. |

## 7. Corrections to earlier advice

- **Relative file path in the keystore command.** An earlier version used `upload-keystore.jks` after `cd android`. That fails. Use the full path, as in section 3.
- **Wrong signing file name.** I pointed you to `local-signing.properties`. Your folder holds `key.properties`, and the build on main reads `local-signing.properties`, so a local release build without that file is signed with the debug key. Use key.properties for the secret values; recreate local-signing.properties only if you build release APKs on your PC.
- **Secrets are not recoverable.** Early on I implied the old values might be viewable. They never are, in GitHub or Cloudflare. Recollect each from its source.
- **Replacing secrets was not required.** The old repo's secrets still worked. They only needed re-entering because the repo moved to a new account.
- **Deploys are not a gate.** The deploy workflows run after code is on main; a failed deploy does not stop a merge.

## 8. Safety checklist

- Never paste secret values or photos of them into chat, issues or commits. Your keystore password was shown in a photo during setup, so change it with keytool -storepasswd and keytool -keypasswd (this does not change your signing identity), then update both secrets.
- Back up upload-keystore.jks and its passwords somewhere private. If it is lost, installed apps can never be updated.
- Check that android\upload-keystore.jks and android\key.properties do **not** appear in the GitHub repo.
- Keep private copies of ACCESS_CODE_KEY and STUDENT_PIN_KEY.
- If a key is ever exposed, regenerate it (Firebase key, Cloudflare API key) and update the secret.
