const ALERT_EMAIL = "";
const GMAIL_QUERY = 'subject:"[GEO Roster]" is:unread has:attachment';

function processGeoRosterEmails() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const threads = GmailApp.search(GMAIL_QUERY);

  if (threads.length === 0) return;

  threads.forEach(thread => {
    const messages = thread.getMessages();
    messages.forEach(message => {
      if (!message.isUnread()) return;

      const body = message.getPlainBody();
      const attachments = message.getAttachments();
      const expectedCounts = parseEmailCounts(body);

      attachments.forEach(attachment => {
        const fileName = attachment.getName();
        if (!fileName.match(/\.xlsx?$/i)) return;

        const tempFile = Drive.Files.create(
          { title: "TEMP_" + fileName, mimeType: MimeType.GOOGLE_SHEETS },
          attachment.copyBlob()
        );

        try {
          const tempSs = SpreadsheetApp.openById(tempFile.id);
          const rawData = tempSs.getSheets()[0].getDataRange().getValues();
          if (rawData.length < 2) return;

          const targetInfo = detectTargetTab(fileName);
          if (!targetInfo) {
            sendAlert(`Could not match filename to a target tab: ${fileName}`);
            return;
          }

          const { tabName, allowedTerms, lookupKey } = targetInfo;
          const headers = rawData[0];
          const termColIndex = headers.findIndex(
            h => h.toString().trim().toLowerCase() === "program term"
          );

          if (termColIndex === -1) {
            sendAlert(`"Program Term" column missing in ${fileName}`);
            return;
          }

          const cleanedRows = [headers];
          for (let i = 1; i < rawData.length; i++) {
            const termVal = rawData[i][termColIndex].toString().trim();
            if (allowedTerms.includes(termVal)) {
              cleanedRows.push(rawData[i]);
            }
          }

          const actualCount = cleanedRows.length - 1;
          const expectedCount = expectedCounts[lookupKey];

          if (expectedCount !== undefined && actualCount !== expectedCount) {
            sendAlert(
              `Count mismatch for ${tabName} (${fileName}).\n` +
              `Email expected: ${expectedCount}\n` +
              `Rows after filtering: ${actualCount}\n` +
              `Sheet was NOT overwritten.`
            );
            return;
          }

          const targetSheet = ss.getSheetByName(tabName);
          if (!targetSheet) {
            sendAlert(`Target tab "${tabName}" not found in Google Sheet for ${fileName}.`);
            return;
          }

          targetSheet.clearContents();
          targetSheet
            .getRange(1, 1, cleanedRows.length, cleanedRows[0].length)
            .setValues(cleanedRows);

        } finally {
          DriveApp.getFileById(tempFile.id).setTrashed(true);
        }
      });

      message.markRead();
    });
  });
}

function parseEmailCounts(body) {
  const counts = {};
  const regex = /(Spring Break|Winter Break|Spring|Fall|Summer|Winter)[^\n]*?(20\d{2})[\s\S]*?Total applicants\s*=\s*(\d+)/gi;
  let match;
  while ((match = regex.exec(body)) !== null) {
    const rawTerm = match[1].toLowerCase();
    const year = match[2];
    const total = parseInt(match[3], 10);

    let key = "";
    if (rawTerm === "spring break") key = `Spring Break ${year}`;
    else if (rawTerm === "winter break" || rawTerm === "winter") key = `Winter Break ${year}`;
    else if (rawTerm === "spring") key = `Spring CY ${year}`;
    else if (rawTerm === "fall") key = `Fall AY ${year}`;
    else if (rawTerm === "summer") key = `Summer ${year}`;

    if (key) counts[key] = total;
  }
  return counts;
}

function detectTargetTab(fileName) {
  const cleanedName = fileName.replace(/\s*(?:For Group)?\.xlsx?$/i, "").trim();

  const match = cleanedName.match(/(Spring Break|Winter Break|Spring(?:\s*&\s*CY)?|Fall(?:\s*&\s*AY)?|Summer|Winter)\s+(20\d{2})$/i);
  if (!match) return null;

  const rawTerm = match[1].toLowerCase();
  const year = match[2];

  if (rawTerm === "spring break") {
    return {
      tabName: `Spring Break ${year}`,
      allowedTerms: ["Calendar Year", "Academic Year", "Spring Break"],
      lookupKey: `Spring Break ${year}`
    };
  }
  if (rawTerm === "winter break" || rawTerm === "winter") {
    return {
      tabName: `Winter Break ${year}`,
      allowedTerms: ["Calendar Year", "Academic Year", "Winter Break"],
      lookupKey: `Winter Break ${year}`
    };
  }
  if (rawTerm.startsWith("spring")) {
    return {
      tabName: `Spring CY ${year}`,
      allowedTerms: ["Calendar Year", "Academic Year", "Spring"],
      lookupKey: `Spring CY ${year}`
    };
  }
  if (rawTerm.startsWith("fall")) {
    return {
      tabName: `Fall AY ${year}`,
      allowedTerms: ["Calendar Year", "Academic Year", "Fall"],
      lookupKey: `Fall AY ${year}`
    };
  }
  if (rawTerm === "summer") {
    return {
      tabName: `Summer ${year}`,
      allowedTerms: ["Calendar Year", "Summer"],
      lookupKey: `Summer ${year}`
    };
  }

  return null;
}

function sendAlert(msg) {
  MailApp.sendEmail(ALERT_EMAIL, "[GEO Roster Automation] Action Needed", msg);
}
