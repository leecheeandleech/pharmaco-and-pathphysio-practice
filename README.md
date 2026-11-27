# Pharmacology Midterm Practice

The course bank contains 681 questions across 25 chapters, including 256 short questions on therapeutic use, contraindications and treatment precautions. It includes 25 extended cases. Feedback appears after each individual submission.

## Run locally

Open a terminal in this folder and run the start command.

~~~powershell
npm start
~~~

Open [the local quiz](http://127.0.0.1:3000/) while the terminal is running. The app uses Node's built-in modules. There is no installation step. An optional PORT environment variable changes the local port.

Choose **Mixed practice** in the topic list to work through the whole bank in an order that mixes body systems, pharmacology, pathophysiology and question formats. The topic and subject appear after you submit an answer. Use **Format → Extended cases** in the regular bank to study the longer shared vignettes. Choose **Format → Short questions** for the concise therapeutic-use and contraindication set. **Theme** offers System, Light and Dark. Answers and flags are stored in your browser for that address.

Use **Progress file** to download or import your answers and flags. The app accepts progress files from this app and the standalone quiz. Import fills unanswered items and combines flags with the current practice.

The [guide coverage audit](COVERAGE.md) lists the learning objectives checked against both guides and gives representative question IDs. The [question-bank log](QUESTION_BANK_LOG.md) records the additions and class coverage.

## Organize chapters

Open **Organize chapters** in the Topics sidebar. The arrows move a chapter within its topic group or move the whole group. Select a chapter to rename it or move it to another group. Type a new group name to create that group.

Choose **Add chapter** to create a chapter with zero questions. You can choose its code before saving. Use that code as `topic` in an import or open the chapter and choose **Add a question**. The editor keeps existing chapter codes and course-guide links when you rename or reorder chapters.

**Save changes** writes the arrangement to `data/catalog.json`. The arrangement controls the sidebar and the Chapter order study view. Mixed practice uses its curated sequence.

## Add or edit questions in the app

Open **Question bank** and choose **Add question** or **Import JSON**. To revise an existing item, open it in the quiz and click **Edit question**. For a shared case, expand its context to edit the text shown across its parts.

Panel changes are saved in `data/question-edits.json`. New questions appear in their chapter, All topics, and Mixed practice. The app keeps answers for prompt and explanation edits. If you change a choice or the correct letter, that question opens for a new attempt and keeps its flag.

### Question import JSON

Upload a single object or an array of objects. The panel provides a downloadable template and lists the chapter codes.

~~~json
{
  "topic": "bp",
  "prompt": "Which receptor does losartan directly block?",
  "choices": [
    "Aldosterone receptor",
    "Angiotensin II type 1 receptor",
    "Endothelin A receptor",
    "Vasopressin V₂ receptor",
    "β₁-adrenergic receptor"
  ],
  "answer": "B",
  "why": "Losartan antagonizes the angiotensin II type 1 receptor."
}
~~~

List five distinct choices in A–E order. Optional fields are `context` for a clinical vignette, `zh` for a Chinese takeaway, `subject` (`pharmacology` or `pathophysiology`), and `ref` for a source key from `data/catalog.json`. The app generates a question ID when you leave `id` out. If you supply an ID, use a unique lowercase ID such as `bp-my-question`. The app checks every item before committing the import. Use the editor to revise items already in the bank.

## Edit the course files directly

- **data/questions/** holds one JSON file per chapter. The order of entries determines chapter practice order.
- **data/cases.json** holds shared vignettes keyed by case ID. Set extended to true for a case that should appear in the Extended cases filter.
- **data/catalog.json** holds chapter labels, guide links and source keys.
- **data/mixed-practice.json** holds the curated question order. New questions from the panel follow the curated order.
- **data/question-edits.json** stores additions and overrides made from the panel. Keep this file when backing up the bank.

Append an object to the appropriate chapter file. Use a unique id. Set type to c for a clinical vignette, m for a mechanism item, s for a short therapeutic-use or precaution question, or the ID of a shared case. The context field contains the single-question vignette or any information added for that part of a shared case. It can be an empty string when the prompt is self-contained.

~~~json
{
  "id": "bp-your-new-item",
  "type": "c",
  "context": "The vignette for the question.",
  "prompt": "Which option best answers the question?",
  "options": {
    "A": "First choice",
    "B": "Second choice",
    "C": "Third choice",
    "D": "Fourth choice",
    "E": "Fifth choice"
  },
  "answer": "B",
  "why": "English explanation.",
  "zh": "中文要点",
  "ref": "ckd",
  "subject": "pharmacology"
}
~~~

The ref field is optional and uses a key from data/catalog.json. Set the optional subject field to pharmacology or pathophysiology to display the subject in Mixed practice feedback. To include a new question in Mixed practice, insert its ID into data/mixed-practice.json. Keep the IDs for each shared case together in part order. Keep an existing question's ID and choice letters stable when revising its wording. Use a new ID if replacing the question itself so saved answers still identify what was answered.

Run the bank validation from this folder after edits.

~~~powershell
npm run check
~~~

Refresh the browser to load edits. Shared-case parts stay consecutive in mixed order.
