const ALERT_EMAIL = "your-email@example.com"; // send mismatch alerts, feel free to edit this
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

      let messageSucceeded = true;
      let excelAttachmentFound = false;

      attachments.forEach(attachment => {
        const fileName = attachment.getName();
        if (!fileName.match(/\.xlsx?$/i)) return;

        excelAttachmentFound = true;

        let tempFile;

        try {
          tempFile = Drive.Files.create(
            {
              name: "TEMP_" + fileName,
              mimeType: MimeType.GOOGLE_SHEETS
            },
            attachment.copyBlob()
          );

          const tempSs = SpreadsheetApp.openById(tempFile.id);
          const rawData = tempSs.getSheets()[0].getDataRange().getValues();

          if (rawData.length < 2) {
            sendAlert(`No roster rows were found in "${fileName}". The Google Sheet was not overwritten.`);
            messageSucceeded = false;
            return;
          }

          const targetInfo = detectTargetTab(fileName);
          if (!targetInfo) {
            sendAlert(`The attachment filename "${fileName}" could not be matched to a target tab. The Google Sheet was not overwritten.`);
            messageSucceeded = false;
            return;
          }

          const { tabName, allowedTerms, lookupKey } = targetInfo;
          const headers = rawData[0];

          const termColIndex = headers.findIndex(
            h => h.toString().trim().toLowerCase() === "program term"
          );

          if (termColIndex === -1) {
            sendAlert(`The required "Program Term" column was not found in "${fileName}". The Google Sheet was not overwritten.`);
            messageSucceeded = false;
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

          if (expectedCount === undefined) {
            sendAlert(
              `Could not find the expected applicant count in the email body for "${tabName}" (${fileName}).\n` +
              `Rows after filtering: ${actualCount}\n` +
              `The Google Sheet was not overwritten.`
            );
            messageSucceeded = false;
            return;
          }

          if (actualCount !== expectedCount) {
            sendAlert(
              `Applicant count mismatch detected for "${tabName}" (${fileName}).\n` +
              `Expected count from email: ${expectedCount}\n` +
              `Actual rows after filtering: ${actualCount}\n` +
              `The Google Sheet was not overwritten.`
            );
            messageSucceeded = false;
            return;
          }

          const targetSheet = ss.getSheetByName(tabName);

          if (!targetSheet) {
            sendAlert(`The target tab "${tabName}" was not found in the Google Sheet for "${fileName}". No data was overwritten.`);
            messageSucceeded = false;
            return;
          }

          targetSheet.clearContents();
          targetSheet
            .getRange(1, 1, cleanedRows.length, cleanedRows[0].length)
            .setValues(cleanedRows);

        } catch (error) {
          messageSucceeded = false;

          sendAlert(
            `An unexpected error occurred while processing "${fileName}".\n\n` +
            `Error details: ${error.message}\n\n` +
            `Please review and update the roster manually.`
          );

        } finally {
          if (tempFile && tempFile.id) {
            try {
              DriveApp.getFileById(tempFile.id).setTrashed(true);
            } catch (error) {
              console.error(`Failed to delete temporary file ${tempFile.id}: ${error.message}`);
            }
          }
        }
      });

      if (!excelAttachmentFound) {
        sendAlert(
          `An unread "[GEO Roster]" email was found, but it did not contain a valid Excel (.xls or .xlsx) attachment.`
        );
        messageSucceeded = false;
      }

      if (messageSucceeded) {
        message.markRead();
      }
    });
  });
}

function parseEmailCounts(body) {
  const counts = {};

  const text = body
    .replace(/&#x73;/gi, "s")
    .replace(/&#x20;/gi, " ")
    .replace(/&#xA0;/gi, " ")
    .replace(/&nbsp;/gi, " ");

  const sections = [
    {
      regex: /Spring(?:\s+Semester)?\s*&\s*(?:Calendar Year|CY)\s+(20\d{2})[\s\S]*?Total applicants\s*\**\s*=\s*(\d+)/i,
      key: year => `Spring CY ${year}`
    },
    {
      regex: /Winter Break\s+(20\d{2})[\s\S]*?Total applicants\s*\**\s*=\s*(\d+)/i,
      key: year => `Winter Break ${year}`
    },
    {
      regex: /Fall(?:\s+Semester)?\s*&\s*(?:Academic Year|AY)\s+(20\d{2})[\s\S]*?Total applicants\s*\**\s*=\s*(\d+)/i,
      key: year => `Fall AY ${year}`
    },
    {
      regex: /Summer\s+(20\d{2})[\s\S]*?Total applicants\s*\**\s*=\s*(\d+)/i,
      key: year => `Summer ${year}`
    },
    {
      regex: /Spring Break\s+(20\d{2})[\s\S]*?Total applicants\s*\**\s*=\s*(\d+)/i,
      key: year => `Spring Break ${year}`
    }
  ];

  sections.forEach(({ regex, key }) => {
    const match = text.match(regex);

    if (match) {
      counts[key(match[1])] = parseInt(match[2], 10);
    }
  });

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
  MailApp.sendEmail(
    ALERT_EMAIL,
    "[GEO Roster Automation] Action Needed",
    msg
  );
}
