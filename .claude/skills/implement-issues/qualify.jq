# Pick the issues the poller should start, from the GraphQL `issues` nodes
# that poll.sh fetches. Reads a JSON array of issue nodes; prints one object
# per issue: {number, title, qualifies, reason}, where `title` is null unless joeyday opened the issue (anyone else can retitle it). `reason` says why an issue
# was skipped, and is "ok" for the ones that qualify.
def owner: "joeyday";

def names: [.labels.nodes[].name];

def last_agent_ready_actor:
  [.timelineItems.nodes[] | select(.label.name == "agent-ready")]
  | sort_by(.createdAt) | last | .actor.login // null;

def verdict:
  names as $labels
  | if ($labels | index("agent-ready")) == null then "no agent-ready label"
    elif ($labels | index("ready")) == null then "not ready"
    elif ($labels | index("needs-design")) != null then "needs-design"
    elif ($labels | index("in-progress")) != null then "already in-progress"
    elif [.blockedBy.nodes[] | select(.state == "OPEN")] | length > 0 then "open blockers"
    elif last_agent_ready_actor != owner then "agent-ready not added by \(owner)"
    elif .lastEditedAt != null and .editor.login != owner then "body last edited by someone else"
    elif .lastEditedAt == null and .author.login != owner then "body not written by \(owner)"
    else "ok" end;

.[] | verdict as $v | { number, title: (if .author.login == owner then .title else null end), qualifies: ($v == "ok"), reason: $v }
