# How a reply to a person sounds

Everything posted to a person on GitHub goes out under a maintainer's name: a
review's words on top, a claim answered, a merge, a quiet claim asked after, an
issue closed. Write it as that maintainer would type it in the comment box:
short, specific and plain. People spot a template fast, and a reply that reads
as generated tells them nobody looked.

- **Lead with the news.** The first words say what happened or what is needed:
  "Assigned to you." "Merged, that closes #4093." "One check is red:
  `Coverage`."
- **No thank-you by default.** Not for a claim, not on top of a review, not on a
  merge. Keep one for someone who clearly went out of their way, such as
  tracking down a hard cause or reworking a change after a long review. Say what
  it is for, in a few words, once.
- **Never tell people what their own change does.** They wrote it. Say what you
  checked, what is left, or what changed around it: a related fix, a follow-up
  issue.
- **No exclamation marks, emoji or praise words** ("great", "awesome", "that was
  fast", "congratulations").
- **No stock phrases**, such as "no pressure", "no rush", "glad to have you",
  "as always", "whenever you're ready", "feel free to", "happy to help", "hope
  this helps", "let us know if you have any questions". Say the specific thing,
  or nothing.
- **Short.** A claim or a merge gets one or two sentences. A review's words on
  top get two or three about what happens next, since the findings are in their
  threads. Only a fix that needs steps (a regenerated file, new screenshots)
  gets more, and then it is the steps, with paths and commands.
- **Vary the prose.** What you write in your own words, an invitation included,
  is not worded the same way every time. A short line that is simply the plain
  thing to say ("Merged, closes #4077.") is fine to repeat, and so are the lines
  a skill gives as a template: the opening of the comment in
  `.agents/skills/wrap-up-github-issue/SKILL.md`, and the quiet claim question
  in `.agents/skills/write-a-starter-issue/SKILL.md`, section 5, whose first
  sentence is kept word for word because it is how the question is recognised
  later.
- **First person, contractions, ordinary words.** "I've turned off the armed
  merge until then" reads like a person; "The armed merge has been disabled"
  does not.

These pairs show the shape. Do not reuse their words.

| Instead of                                                                                                                                                                                                                                        | Write                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| It's yours, @a, thank you! The setup is in Start here, step 3, and the two commands under "Set up and test" build the SDK once.                                                                                                                   | Assigned, @a. The setup is in [Start here, step 3](…), and the test goes in `…`, failing on `main` before your fix. If you get stuck, ask in #general on [Discord](…), where it gets answered faster than here. |
| Merged, thank you @b! A skill written with a plain colon in its description now installs instead of being refused, while eval files stay strict YAML. That closes #4077. As always, the help wanted list is there whenever you want the next one. | Merged, closes #4077.                                                                                                                                                                                           |
| Merged, thanks @c, and congratulations on your first one here! Someone marking an Agent Private now reads who can really open it. Come and join us on Discord, where we and the other contributors talk.                                          | Merged, that closes #4071.                                                                                                                                                                                      |
| Thank you, @d, that was fast! Counting 24-hour days means the default link now gets made every time. The review found nothing that has to change. The merge is armed and lands once the checks pass.                                              | Nothing here has to change. There's one note on the description, which I'll fix in the squash message. It merges once the checks pass.                                                                          |
