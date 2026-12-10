# AI Decision Output Routing System

## How It Works

```
┌─────────────────────────────────────────────────────────────────┐
│                      MEETING RECORDING                          │
│                                                                 │
│  User records meeting → Audio captured → User stops recording  │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│                      AI PROCESSING                              │
│                                                                 │
│  ┌──────────────────┐         ┌──────────────────┐              │
│  │ Listener Agent   │         │ Decision Agent   │              │
│  │                  │         │                  │              │
│  │ Audio → Text     │───▶     │ Text → Items     │              │
│  │                  │         │ + Routing        │              │
│  └──────────────────┘         └──────────────────┘              │
│         │                              │                        │
│         ▼                              ▼                        │
│  transcript.json            decision_output.json                  │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│                    DATABASE STORAGE                             │
│                                                                 │
│  Meeting record saved with:                                    │
│  • Session name                                                │
│  • Audio paths                                                 │
│  • transcript_json (full JSON string)                          │
│  • decision_output_json (full JSON string)                     │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│                  USER OPENS DASHBOARD                           │
│                                                                 │
│  User selects meeting → decision_output.json parsed            │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│                  PAYLOAD CONVERTER                              │
│                                                                 │
│  Reads decision_output.json and routes based on 'route' field: │
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ extracted_items: [                                       │  │
│  │   {                                                      │  │
│  │     "type": "deadline",                                  │  │
│  │     "text": "tomorrow evening",                          │  │
│  │     "route": "calendar",  ◄─────────┐                   │  │
│  │     ...                              │                   │  │
│  │   },                                 │                   │  │
│  │   {                                  │                   │  │
│  │     "type": "action_item",           │                   │  │
│  │     "text": "Create docs",           │                   │  │
│  │     "route": "jira",  ◄──────────┐   │                   │  │
│  │     ...                          │   │                   │  │
│  │   }                              │   │                   │  │
│  │ ]                                │   │                   │  │
│  └──────────────────────────────────┼───┼───────────────────┘  │
│                                     │   │                       │
└─────────────────────────────────────┼───┼───────────────────────┘
                                      │   │
                    ┌─────────────────┘   └─────────────────┐
                    │                                        │
                    ▼                                        ▼
┌──────────────────────────────────┐  ┌──────────────────────────────────┐
│    JIRA PAYLOAD CONVERTER        │  │  CALENDAR PAYLOAD CONVERTER      │
│                                  │  │                                  │
│  • Extract summary from text     │  │  • Parse date from text          │
│  • Analyze context for priority  │  │    ("tomorrow" → ISO datetime)   │
│  • Parse due date if deadline    │  │  • Extract time of day           │
│  • Add speaker to description    │  │    ("evening" → 6:00 PM)         │
│  • Add AI metadata               │  │  • Set default 1-hour duration   │
│  • Add labels                    │  │  • Add speaker to description    │
│                                  │  │  • Add AI metadata               │
│  Output:                         │  │                                  │
│  {                               │  │  Output:                         │
│    "project": "PROJ",            │  │  {                               │
│    "summary": "Create docs",     │  │    "summary": "tomorrow evening",│
│    "description": "...",         │  │    "description": "...",         │
│    "priority": "Medium",         │  │    "start_time": "2026-01-12...",│
│    "dueDate": null,              │  │    "end_time": "2026-01-12...",  │
│    "labels": [...]               │  │    "location": "",               │
│  }                               │  │    "attendees": []               │
│                                  │  │  }                               │
└──────────────┬───────────────────┘  └──────────────┬───────────────────┘
               │                                     │
               ▼                                     ▼
┌──────────────────────────────────┐  ┌──────────────────────────────────┐
│      JIRA DASHBOARD              │  │    CALENDAR DASHBOARD            │
│                                  │  │                                  │
│  • Display converted payloads    │  │  • Display converted payloads    │
│  • Fetch real Jira data:         │  │  • Show parsed dates/times       │
│    - Projects                    │  │  • Allow editing:                │
│    - Users                       │  │    - Title                       │
│    - Issue types                 │  │    - Date/time                   │
│    - Priorities                  │  │    - Location                    │
│  • Allow editing all fields      │  │    - Attendees                   │
│  • Search for duplicates         │  │  • Search for duplicates         │
│  • Create or update issues       │  │  • Create or update events       │
│                                  │  │                                  │
└──────────────┬───────────────────┘  └──────────────┬───────────────────┘
               │                                     │
               ▼                                     ▼
┌──────────────────────────────────┐  ┌──────────────────────────────────┐
│         JIRA API                 │  │    GOOGLE CALENDAR API           │
│                                  │  │                                  │
│  • Create issue                  │  │  • Create event                  │
│  • Update issue                  │  │  • Update event                  │
│  • Search issues                 │  │  • List events                   │
│  • Fetch metadata                │  │  • Search events                 │
│                                  │  │                                  │
└──────────────────────────────────┘  └──────────────────────────────────┘
```

## Key Routing Logic

### Decision Agent Output
```json
{
  "extracted_items": [
    {
      "route": "calendar",  // ← This determines destination
      "type": "deadline",
      "text": "tomorrow evening",
      ...
    },
    {
      "route": "jira",      // ← This determines destination
      "type": "action_item",
      "text": "Create API docs",
      ...
    }
  ]
}
```

### Payload Converter Routing
```python
for item in extracted_items:
    route = item.get('route', 'summary')
    
    if route == 'jira':
        jira_payload = convert_to_jira_payload(item)
        jira_items.append(jira_payload)
    
    elif route == 'calendar':
        calendar_payload = convert_to_calendar_payload(item)
        calendar_items.append(calendar_payload)
```

### Dashboard Display
```javascript
// JiraDashboard.js
const converted = await ipcRenderer.invoke('convert-decision-output', decisionOutput);
// Only shows items where route === 'jira'
converted.jira_items.forEach(item => {
  // Display in Jira form
});

// CalendarDashboard.js
const converted = await ipcRenderer.invoke('convert-decision-output', decisionOutput);
// Only shows items where route === 'calendar'
converted.calendar_items.forEach(item => {
  // Display in Calendar form
});
```

## Smart Conversions

### Date Parsing Examples
```
Input                    →  Output
─────────────────────────────────────────────────────
"tomorrow"               →  2026-01-12T09:00:00
"tomorrow evening"       →  2026-01-12T18:00:00
"next week"              →  2026-01-18T09:00:00
"in 3 days"              →  2026-01-14T09:00:00
"today at 3pm"           →  2026-01-11T15:00:00
"tomorrow morning"       →  2026-01-12T09:00:00
"tomorrow afternoon"     →  2026-01-12T14:00:00
"tomorrow night"         →  2026-01-12T20:00:00
```

### Priority Extraction Examples
```
Context                                  →  Priority
───────────────────────────────────────────────────────
"This is urgent and critical"            →  High
"We need this ASAP"                      →  High
"Do this when possible"                  →  Low
"Low priority task"                      →  Low
"Regular task"                           →  Medium
```

### Summary Cleaning Examples
```
Input                    →  Output
─────────────────────────────────────────────────────
"of tomorrow evening"    →  "tomorrow evening"
"Create"                 →  "Create API documentation" (uses context)
"Very long text..."      →  "Very long text..." (truncated to 100 chars)
```

## Error Handling

```
┌─────────────────────────────────────────────────────┐
│  Each step has error handling:                      │
│                                                     │
│  1. AI Processing fails                             │
│     → No JSON files created                         │
│     → Database saves without JSON                   │
│     → Dashboard shows "No data available"           │
│                                                     │
│  2. Payload conversion fails                        │
│     → Error logged to console                       │
│     → Dashboard shows error message                 │
│     → User can still view raw data                  │
│                                                     │
│  3. Jira/Calendar API fails                         │
│     → Error shown in alert                          │
│     → User can retry                                │
│     → Data not lost (still in database)             │
│                                                     │
│  4. Invalid credentials                             │
│     → Authentication error shown                    │
│     → User directed to settings                     │
│     → Can update credentials and retry              │
└─────────────────────────────────────────────────────┘
```

## Benefits of This Architecture

1. **Separation of Concerns**: AI, conversion, and presentation are separate
2. **Flexibility**: Easy to add new routes (Slack, Teams, etc.)
3. **Testability**: Each component can be tested independently
4. **Maintainability**: Changes to one part don't affect others
5. **Extensibility**: New conversion logic can be added without changing AI
6. **User Control**: AI provides suggestions, user has final say
7. **Audit Trail**: Everything stored in database for history
