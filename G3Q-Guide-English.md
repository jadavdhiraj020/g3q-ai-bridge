# G3Q AI Bridge | Beginner’s guide

G3Q AI Bridge reads the current G3Q practice question, sends it to the AI chat you choose, and fills in the answer. It supports English, Gujarati and Hindi across multiple choice, true/false, fill in the blank, matching and reordering.

**For your first question, turn off Auto-submit before clicking Start Auto.** The default settings submit the answer and move to the next question automatically. AI can make mistakes, so start by checking each answer yourself.

Use the extension only where AI assistance is allowed. The selected AI service receives the question and answer choices. Avoid sending private information.

## 1. What you need

- A laptop or desktop with an up-to-date version of Google Chrome or Microsoft Edge. These steps won’t work in mobile Chrome.
- Internet access, a G3Q practice quiz and access to one AI chat. Sign in where required.
- Permission to enable **Developer mode** in your browser. If your school or workplace blocks it, ask the administrator.

You don’t need coding experience, Node.js, Python or an API key.

## 2. Download and extract the extension

1. On your computer, [download the extension ZIP](https://github.com/jadavdhiraj020/g3q-ai-bridge/releases/latest/download/g3q-ai-bridge.zip). You can also open the [GitHub project](https://github.com/jadavdhiraj020/g3q-ai-bridge) and choose **Code → Download ZIP**. If you don’t have access, ask the friend who sent this guide for the ZIP.
2. Find `g3q-ai-bridge.zip` in **Downloads**. On Windows, right-click it and choose **Extract All → Extract**. On a Mac, double-click the ZIP.
3. Move the extracted folder somewhere permanent, such as **Documents**. Open it and look for `manifest.json`, `popup.html` and `background.js`. If you see another folder with a similar name, open that one too.
4. Remember the folder where you can see **manifest.json** directly. That’s the folder you’ll select next. Keep it in place after installation.

## 3. Install with Load unpacked

“Load unpacked” lets the browser run the extension from the folder you just extracted.

1. Type `chrome://extensions` in Chrome’s address bar or `edge://extensions` in Edge’s address bar. Press **Enter**.
2. Turn on **Developer mode**. In Chrome, look near the top right.
3. Click **Load unpacked**. Select the folder containing `manifest.json` and click **Select Folder** or **Open**. Select the whole folder. Leave the ZIP and individual files alone.
4. Check that **G3Q AI Bridge** appears in the list and is switched on.
5. Click the **Extensions** puzzle icon in the browser toolbar. Pin G3Q AI Bridge or choose **Show in toolbar**. Clicking its icon opens a small settings window called the **popup**.
6. Refresh any quiz or AI tabs that were already open.

## 4. Which tabs should stay open?

For your first run, use two regular tabs in the **same browser profile**. Keep both open. You can leave the quiz in front.

| Tab | What to open | How to tell it’s ready |
|---|---|---|
| 1. Quiz | Sign in to [G3Q](https://quiz.g3q.ai/) and open a practice quiz. | You can see a question and its answer controls. |
| 2. AI | Open a fresh chat, for example at [ChatGPT](https://chatgpt.com/). | You can type a message. Any sign-in or CAPTCHA is complete. |

If your AI is only available in a browser sidebar, use the clipboard steps in section 7.

## 5. Try your first question

1. Return to the quiz tab and click the **G3Q AI Bridge** toolbar icon.
2. Under **AI Provider**, choose the AI you opened. For the example above, choose **ChatGPT**. You can also choose Google AI Mode, DeepSeek, Claude, Gemini or Perplexity. For Google, choose **Google AI Mode (Fast)** and click **Open** to reach AI Mode.
3. If you see **Grant Access**, check the website name before granting permission. For **Custom AI URL…**, enter the chat website’s address and click **Save & Connect**.
4. **Connected** means the extension found a tab. Click **Focus** to inspect it. If several chats are listed, select the one you want. If none is open, click **Open** to sign in first, or let Auto open a tab when it detects a question.
5. Open **More options** and turn **Auto-submit** off. Look for **Fill only** above the start button. **Auto-next after submit** will also be disabled.
6. Click **Start Auto**. If a browser banner says the extension “started debugging this browser,” leave it open while using Auto. The extension uses this browser feature to click and drag quiz items.
7. Watch the small panel on the quiz page. You should see **Waiting for…** followed by **Filling…**. Avoid switching conversations, editing the AI message or clicking answers while it works.
8. Check the filled answer. If you need to correct it, click **Pause Auto** first. Click **Submit**, then **Next** on the quiz. If Auto is still on, it will detect the next question. If you paused, click **Start Auto** to resume.

## 6. Choose how much to automate

Open **More options** in the popup.

| What you want | Auto-submit | Auto-next after submit |
|---|---|---|
| Review every answer and click Submit and Next yourself | Off | Disabled |
| Submit automatically and wait for you to click Next | On | Off |
| Fill, submit and advance automatically | On | On |

**Min time before submit (sec)** sets the minimum wait before automatic submission. To guarantee time for review, keep **Auto-submit** off.

To stop, click **Pause Auto** in the popup or **Pause** on the quiz panel. Pausing cannot undo a message already sent or an answer already submitted. Check that Auto is off when you finish a quiz.

## 7. Use Clipboard / AI Sidebar

The clipboard holds the last thing you copied. In this mode, you move the question and answer between the quiz and the AI yourself.

1. Choose **Clipboard / AI Sidebar** under **AI Provider**. Check that **Auto-submit** is off.
2. On the quiz tab, click **Copy Prompt** in the popup. This copies the question and the instructions for the AI.
3. Paste the text into your AI chat or sidebar and send it. Wait for the full reply, then copy the answer.
4. Return to the **same question** and click **Fill Answer**. If the browser asks for clipboard access, check the site before allowing it.
5. Review the answer, click **Submit** and move to the next question. Repeat as needed.

The quiz panel calls these buttons **Copy** and **Fill**. To prevent new questions from replacing something else you copied, turn off **Auto-copy when AI Auto is off**.

## 8. If something goes wrong

| What you see | What to do |
|---|---|
| “Manifest file is missing” | Open the extracted folder and select the folder where you can see `manifest.json` directly. |
| No panel on the quiz | Check that the extension is enabled, open an actual practice question and refresh the page. |
| “Tab missing” or “Needs access” | Select the correct chat again, or click **Open**. Use **Grant Access** if prompted. |
| AI isn’t answering | Click **Focus** and check for sign-in, CAPTCHA or usage limits. Wait if the AI is still writing. |
| You’re unsure whether a prompt or answer went through | Pause. Check the latest chat message and the quiz result. If the answer was submitted, advance manually. Use **Retry** only after confirming the action is still needed and fixing the problem. |
| Matching or reordering is stuck | Close Developer Tools on the quiz tab. If you closed the debugging banner, check the quiz state before restarting Auto. |

## 9. Update, disable or remove

- **Update** — Pause Auto. Download and extract the latest ZIP. Replace the files inside the original installation folder with the new files. On the browser’s Extensions page, click **Reload ↻** on G3Q AI Bridge. Refresh both the quiz and AI tabs.
- **Disable temporarily** — On the Extensions page, switch G3Q AI Bridge off.
- **Remove completely** — On the Extensions page, click **Remove** and confirm. You can then delete the extracted folder.

**Next time** — Open your quiz and AI chat → check the provider and submission settings → click **Start Auto** → pause when finished.
