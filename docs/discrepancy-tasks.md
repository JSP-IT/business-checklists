# Discrepancy task file

[Stock Counter](https://github.com/JSP-IT/stock-counter) counts stock on a phone, without a network. The differences that
someone should look into can be saved as a file and imported here as tasks. This document defines the file. Both apps test
against the same example, [`examples/stock-counter-discrepancy-tasks.json`](examples/stock-counter-discrepancy-tasks.json):
Stock Counter that it writes exactly that file, Business Checklists that importing it makes exactly two tasks, once.

The transfer goes one way and by hand: a person saves the file, moves it and imports it. No quantity changes in either app
or in any other.

## Format, version 1

JSON in UTF-8, at most 1 MB.

```json
{
  "format": "stock-counter-discrepancy-tasks",
  "formatVersion": 1,
  "count": {
    "name": "Varasto, joulukuu 2026",
    "completedAt": "2026-12-30T14:05:00Z"
  },
  "tasks": [
    {
      "sourceId": "stock-counter:discrepancy:3f2a9c0d5b7e4816a1c4d8e2f6079b35-12",
      "product": {
        "sku": "KAH-003",
        "name": "Espressopavut 500 g",
        "location": "Hylly A",
        "unit": "kpl"
      },
      "expected": "20",
      "counted": "18",
      "difference": "-2"
    }
  ]
}
```

| Field | Rules |
|---|---|
| `format` | Always `stock-counter-discrepancy-tasks` |
| `formatVersion` | The whole number `1` |
| `count.name` | The count's name, at most 100 characters; may be empty or missing |
| `count.completedAt` | When the count was marked complete, an RFC 3339 time with an offset |
| `tasks` | 1 to 200 discrepancies |
| `sourceId` | `stock-counter:discrepancy:<count>-<row>`: the count's 32 random hexadecimal digits and the number of the row in it (1 to 19 digits, not starting with zero). Unique in the file. At most 80 characters, like the keys of the suite's [task endpoint](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/integration.md#task-endpoints). |
| `product` | `sku`, `barcode` and `location` at most 100 characters, `name` at most 300, `unit` at most 20. Each may be missing, but one of `name`, `sku` and `barcode` is required. Stock Counter writes `barcode` only when there is no SKU. |
| `expected` | The quantity on the product list, or `null` when the product was not on the list for that location |
| `counted` | The counted quantity, zero or more, or `null` when the product was not counted and is taken as missing. Not `null` together with `expected`. |
| `difference` | `counted` minus `expected`, a `null` taken as zero. Zero only when `expected` is `null`. |

- **Quantities** are strings, so that no program rounds them: `^-?\d{1,10}(\.\d{1,3})?$`, a point as the decimal
  separator, at most 1,000,000,000 (a difference at most twice that).
- **Texts** have no control characters. Line breaks are read as spaces.
- **Left out on purpose:** costs, notes, count times of products, the products that were not chosen, and anything about
  the phone or its user. An importing app shows and stores nothing from fields it does not know.
- **Compatibility:** a reader ignores unknown fields, so optional fields can be added to version 1. A change that an old
  reader would misunderstand gets a new `formatVersion`. This app refuses a newer version and says so.

## How Business Checklists imports it

1. **Preview.** *Checklists → Import tasks* reads the file and shows a proposed task for each discrepancy. Nothing is
   created.

   | Discrepancy | Proposed title | In Finnish |
   |---|---|---|
   | Less than expected, or not counted | Investigate missing stock: … | Selvitä puuttuva tavara: … |
   | More than expected | Resolve an inventory discrepancy: … | Selvitä varastopoikkeama: … |
   | Not on the list for the location | Check the storage location: … | Tarkista varastopaikka: … |

   The facts of the file are proposed as the task's instructions. The person chooses the tasks and may edit both texts.
2. **Destination.** A new one-off checklist, or an open checklist that the person may add tasks to: any for managers and
   administrators, their own for employees. A shared checklist is work for the whole team, so an employee cannot add to
   it. Not offered to anyone: example data, which can be removed as a whole, and a task that another app sent, because that
   app waits for that one task to be done.
3. **Confirmation.** The page tells how many tasks go where, and the button creates them, all or none. Each becomes a
   required item. In a new checklist the source is shown on the checklist, in an existing one on the item.

**The same task only once.** Every imported item keeps its `sourceId`, and an id can be in the app only once, whoever
imports it. This is the same idea as the `Idempotency-Key` of the suite's tasks, but for the whole app instead of one
person, because a file can be given to someone else. An id that is there already is shown as *Already imported*, with a link
if the person may open the checklist, and is never created again, also when two people import at the same time. That holds
when the task has been done or its checklist cancelled. Deleting the checklist frees its ids. If a count is reopened in
Stock Counter and a product is counted again, the id stays the same, so the first task stays as it is.

The server checks the file and the person's rights both in the preview and in the import, and trusts nothing from the
browser. The endpoints are in the [API reference](api.md#tasks-from-a-stock-count). They need no other system and work in
isolated mode too.
