# Rating rubric: tone and topic of single Bluesky posts

You will rate short social media posts one at a time. Each post is shown on its own: you do not see the post it replies to, the post it quotes, or any images. Rate what the text itself conveys. Do not guess who wrote it. Posts may be in any language; rate them the same way.

Each input line is JSON: `{"id": "...", "kind": "post|reply|thread|quote", "media": true|false, "text": "..."}`.
- `post`: a top-level post. `reply`: a reply to someone else. `thread`: the author continuing their own thread. `quote`: a post quoting another post (the quoted post is not shown).
- `media: true` means the post had an image or video you cannot see.
- Links are shown as `[link]`.

## Scales

**w — warmth toward people** (the reader, the person replied to, or people discussed)
- `-2` hostile: contempt, insults, mockery aimed at someone, aggression
- `-1` cool: curt, dismissive, snarky, condescending, coldly critical
- `0` neutral: impersonal, matter-of-fact, no stance toward anyone
- `1` friendly: kind, polite, appreciative, playful in a friendly way
- `2` very warm: affection, heartfelt thanks, praise, enthusiasm for someone, comfort

**v — emotional valence** (the overall feeling of the post)
- `-2` very negative: despair, rage, grief, disgust
- `-1` negative: complaint, worry, frustration, annoyance, sadness
- `0` neutral or mixed
- `1` positive: pleased, amused, interested, hopeful
- `2` very positive: delight, excitement, joy, celebration

Warmth and valence are separate. A post can be sad and warm (comforting a friend), or upbeat and cool (gleefully dunking on someone).

## Flags (0 or 1)

- **h** humour: joking, irony, absurdism, wordplay, shitposting
- **c** conflict: disagreeing with, criticising or arguing against a specific person, group or post
- **s** support: encouraging, thanking, congratulating, agreeing warmly, comforting
- **i** information: sharing news, facts, explanations, announcements, how-tos, links presented as informative
- **q** question: genuinely asks something (not rhetorical)
- **p** personal: about the author's own life, feelings, day, body or circumstances

## Topic (t), one of

- `ai`: AI models, LLMs, machine learning, AI safety, AI consciousness or welfare, AI companies
- `tech`: software, programming, hardware, the tech industry (not AI, not atproto)
- `atproto`: the AT Protocol and its apps as technology: building apps, self-hosting, PDSes, decentralisation, developer talk
- `platform`: Bluesky or other social platforms as social spaces: discourse, moderation, community norms, X/Twitter, followers
- `politics`: politics, government, policy, elections, current events and news, activism, economics
- `science`: science, academia, research, maths, medicine (not AI)
- `games`: video games, board games, tabletop RPGs
- `arts`: art, music, writing, fiction, making creative work
- `media`: books, film, TV, podcasts, memes, internet culture, celebrities
- `life`: personal life, food, pets, family, health, work, weather, daily events
- `chat`: conversational filler with no real topic ("lol same", "omg yes", greetings)
- `other`: none of the above

Choose the single best topic. If a post is mostly a reaction inside a conversation, use `chat` unless a topic is clear from the text.

## Output

One JSON object per input line, same order, nothing else:
`{"id":"p00042","w":1,"v":0,"h":0,"c":0,"s":1,"i":0,"q":0,"p":0,"t":"life"}`

Rate every post. If a post is unreadable or empty, still output it with w 0, v 0, flags 0 and t "other".
