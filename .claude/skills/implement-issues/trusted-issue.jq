# Filter issue nodes from GraphQL down to what an agent may read. Anyone can
# open an issue or edit its title, and its author can edit the body after the
# fact, so text is only passed on when it came from joeyday:
#
# - the body, when its current text is joeyday's: if it was ever edited, the
#   last editor is joeyday (a deleted editor account doesn't count), and if it
#   never was, joeyday wrote it;
# - the title, only when joeyday opened the issue, since the author can rename
#   an issue without it showing as an edit.
#
# Any other issue comes out as {number, untrusted: true}. With --arg full true,
# a trusted issue also carries its state and labels (those can't be set by
# someone without write access, so they are safe to read).
def owner: "joeyday";

def body_trusted:
  if .lastEditedAt != null then .editor.login == owner
  else .author.login == owner end;

.[] | if body_trusted then
  { number, body }
  + (if .author.login == owner then { title } else {} end)
  + (if $full == "true" then { state, labels: [.labels.nodes[].name] } else {} end)
else
  { number, untrusted: true }
  + (if $full == "true" then { state, labels: [.labels.nodes[].name] } else {} end)
end
