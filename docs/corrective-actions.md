# Corrective action file

[Security Audit Toolkit](https://github.com/JSP-IT/security-audit-toolkit) registers the risks of a security review and the
corrective actions that reduce them. A file of those actions can be imported here as tasks. This document defines the file.
An example is in
[`examples/security-audit-toolkit-corrective-actions.json`](examples/security-audit-toolkit-corrective-actions.json), and
the tests of Business Checklists import it.

The transfer goes one way and by hand: a person saves the file, moves it and imports it. **Nothing is sent back to Security
Audit Toolkit.** When a task is done here, a person marks the action done there.

## Format, version 1

JSON in UTF-8, at most 1 MB.

```json
{
  "format": "business-suite/corrective-actions",
  "version": 1,
  "source": "security-audit-toolkit",
  "exportedAt": "2027-01-01T10:00:00Z",
  "actions": [
    {
      "id": "7c1f0a52-3d0b-4f6e-9a57-2b8f4c6d1e90",
      "title": "Require two-step sign-in for remote access",
      "instructions": "Turn on two-step sign-in in the VPN service for every account.",
      "dueOn": "2027-02-01",
      "severity": "critical",
      "risk": { "number": 12, "title": "Remote access lacks two-step sign-in" },
      "url": "https://audit.example.com/o/1/risks/12"
    }
  ]
}
```

| Field | Rules |
|---|---|
| `format` | Always `business-suite/corrective-actions` |
| `version` | The whole number `1` |
| `source` | Always `security-audit-toolkit` |
| `exportedAt` | When the file was saved, an RFC 3339 time with an offset |
| `actions` | 1 to 200 corrective actions |
| `id` | The action's own id, 1 to 50 letters, digits or the marks `.` `_` `:` `-`. Unique in the file, the same in every later file, and not used for another action, also not in another installation: a UUID is good. |
| `title` | What to do, 1 to 300 characters |
| `instructions` | How to do it, at most 8000 characters; may be empty |
| `dueOn` | The day when it should be done, `YYYY-MM-DD`, or `null` |
| `severity` | `critical`, `high`, `medium` or `low` |
| `risk` | The risk that the action reduces: its `number`, a whole number from 1, and its `title`, 1 to 300 characters |
| `url` | An `http` or `https` address of at most 500 characters that opens the risk, or `null` |

- **Texts** have no control characters. Line breaks in the titles are read as spaces.
- **Compatibility:** a reader ignores unknown fields, so optional fields can be added to version 1. A change that an old
  reader would misunderstand gets a new `version`. This app refuses a newer version and says so. A missing `dueOn` or `url`
  is read as `null`.

## How Business Checklists imports it

It works on the same page and in the same way as the [discrepancies of a stock count](discrepancy-tasks.md).

1. **Preview.** *Checklists → Import tasks* reads the file and shows a proposed task for each action, with a link that opens
   the risk. Nothing is created.

   | In the task | From the file |
   |---|---|
   | Title | `title` |
   | Description | `instructions`, and after them the severity, the risk's number and title, and the due date |
   | Link *Open in Security Audit Toolkit* | `url` |

   The person chooses the tasks and may edit both texts. A description has at most 4000 characters: longer instructions are
   shortened, and the page says so.
2. **Destination.** A new one-off checklist with its due date and responsible person, or an open checklist that the person may
   add tasks to, by the same rules as for a stock count. Only a whole checklist has a due date here, so the page proposes
   the earliest `dueOn` of the chosen actions for a new checklist, and the person may change it. An open checklist keeps its
   own.
3. **Confirmation.** The page tells how many tasks go where, and the button creates them, all or none. Each becomes a
   required item with its link.

**The same task only once.** Every imported item keeps the id `security-audit-toolkit:action:<id>`, and an id can be in the
app only once, whoever imports it. The same file again, or the same action in a newer file, shows the task as *Already
imported* and where it is, if the person may open that checklist. The task is not changed, even if the action has new texts
or a new date in the newer file. That holds when the task has been done or its checklist cancelled. Deleting the checklist
frees its ids.

The server checks the file and the person's rights both in the preview and in the import, and trusts nothing from the
browser; the link is always the one in the file. A file with anything wrong is refused as a whole, and the page says in the
person's language which action and what is wrong. The endpoints are in the
[API reference](api.md#tasks-from-corrective-actions). They need no other system and work in isolated mode too.
