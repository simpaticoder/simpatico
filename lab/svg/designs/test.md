This is an svg embedded directly:

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">
  <rect    x="0"    y="0"  width="400" height="300" fill="#f8fbff" transform="translate(-65, 1) translate(-1, -9)"/>
  <circle cx="200" cy="150" r="60" fill="none" stroke="#5b8def" stroke-width="4"/>
  <circle cx="210" cy="150" r="60" fill="none" stroke="red" stroke-width="4" transform="translate(2, -32)"/>
  <line x1="140" y1="150" x2="260" y2="150" stroke="#c9d6ea" stroke-width="3"/>
  <line x1="200" y1="90" x2="200" y2="210" stroke="#c9d6ea" stroke-width="2"/>
  <text x="200" y="156" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#2b3a55" transform="translate(124, -46)">edit me</text>
</svg>

We have some things to work out, visually. First of all, what's with that weird transform? Also it looks like we're stuck with 4:3 aspect ratio, and no layout manager. I'd like to give the humble svg element the Application Display treatment. The first thing to familiarize with is the message-oriented programming model. That the element has a "mouth" into which you feel add Input. Input is of course constructed mostly as the collapsing of a schema, itself