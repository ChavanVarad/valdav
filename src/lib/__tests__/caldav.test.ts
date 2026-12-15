import { describe, expect, it } from "vitest";
import {
  parseMultistatusCalendars,
  parseMultistatusResources,
  resolveNextcloudCalendarHomeUrl,
} from "../caldav";

describe("Nextcloud CalDAV", () => {
  it("resolves home URL from base URL", () => {
    expect(resolveNextcloudCalendarHomeUrl("https://c.example.com/", "al ice")).toBe(
      "https://c.example.com/remote.php/dav/calendars/al%20ice/"
    );
  });

  it("parses discovered calendars", () => {
    const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:x1="http://apple.com/ns/ical/" xmlns:cs="http://calendarserver.org/ns/">
<d:response><d:href>/remote.php/dav/calendars/al/personal/</d:href><d:propstat><d:prop>
<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
<d:displayname>Personal</d:displayname><x1:calendar-color>#ff0000FF</x1:calendar-color>
<c:supported-calendar-component-set><c:comp name="VEVENT"/><c:comp name="VTODO"/></c:supported-calendar-component-set>
</d:prop></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/calendars/al/inbox/</d:href><d:propstat><d:prop>
<d:resourcetype><d:collection/><c:schedule-inbox/></d:resourcetype></d:prop></d:propstat></d:response>
</d:multistatus>`;
    const cals = parseMultistatusCalendars(xml, "https://c.example.com/remote.php/dav/calendars/al/");
    expect(cals).toHaveLength(1);
    expect(cals[0].name).toBe("Personal");
    expect(cals[0].color).toBe("#ff0000");
    expect(cals[0].components).toEqual(["VEVENT", "VTODO"]);
    expect(cals[0].url).toBe("https://c.example.com/remote.php/dav/calendars/al/personal/");
  });

  it("parses REPORT resources", () => {
    const xml = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response>
<d:href>/cal/a.ics</d:href><d:propstat><d:prop><d:getetag>"abc"</d:getetag>
<c:calendar-data>BEGIN:VCALENDAR
BEGIN:VEVENT
UID:a
END:VEVENT
END:VCALENDAR</c:calendar-data></d:prop></d:propstat></d:response></d:multistatus>`;
    const r = parseMultistatusResources(xml, "https://x/cal/");
    expect(r).toHaveLength(1);
    expect(r[0].etag).toBe("abc");
    expect(r[0].ical).toContain("UID:a");
  });
});
