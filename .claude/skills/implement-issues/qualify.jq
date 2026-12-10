# Decide what the poller does with each issue, from the GraphQL `issues` nodes
# that poll.sh fetches. Reads a JSON array of issue nodes; prints one object
# per issue: {number, title, action, reason, actor}. `action` is "start" for an
# issue that qualifies, "alert" when someone other than joeyday added
# agent-ready, and "skip" otherwise, with `reason` saying why. The title is raw:
# poll.sh runs it through sanitize.mjs before using it.
def owner: "joeyday";

def names: [.labels.nodes[].name];

def last_agent_ready_event:
  [.timelineItems.nodes[] | select(.label.name == "agent-ready")]
  | sort_by(.createdAt) | last;

# A login holds only these characters; anything else is dropped before it can
# reach a log or a brief. A deleted account shows as "ghost".
def actor_login:
  (.actor.login // "ghost") | gsub("[^A-Za-z0-9\\[\\]_-]"; "");

def verdict:
  names as $labels
  | last_agent_ready_event as $event
  | if ($labels | index("agent-ready")) == null then { action: "skip", reason: "no agent-ready label" }
    elif $event == null then { action: "skip", reason: "no agent-ready label event on record" }
    elif ($event | actor_login) != owner then
      ($event | actor_login) as $actor
      | { action: "alert", reason: "agent-ready added by \($actor)", actor: $actor }
    elif ($labels | index("ready")) == null then { action: "skip", reason: "not ready" }
    elif ($labels | index("needs-design")) != null then { action: "skip", reason: "needs-design" }
    elif ($labels | index("in-progress")) != null then { action: "skip", reason: "already in-progress" }
    elif [.blockedBy.nodes[] | select(.state == "OPEN")] | length > 0 then { action: "skip", reason: "open blockers" }
    else { action: "start", reason: "ok" } end;

.[] | { number, title, actor: null } + verdict
