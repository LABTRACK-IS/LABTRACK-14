# LabTrack Enterprise PostgreSQL 18.3 ? Official Live ERD

Auto-generated directly from live `labtrack_db` catalog (100% consistent with Section 6.3).

## Schema Organization
- `labtrack_schema` ? Core relational tables (Campuses, Users, Laboratories, Workstations, Assets, Sessions, Reservations, Maintenance, Reports, AuditLogs, QR, Communications, Financials)
- `ai` ? Python AI microservice tables (`ai_chat_sessions`, `ai_vector_memory`, `telemetry_logs`)
- `audit` ? Universal JSONB row-change ledger (`row_changes`), Transactional Outbox (`outbox_events`), Range-Partitioned Activity Stream (`lab_activity_stream`), `schema_migrations`
- `reporting` ? 11 Reporting Views + 1 Materialized Analytics View (`mv_lab_utilization_analytics`)
- `security` ? Least-privilege roles, RLS helpers, and `SECURITY DEFINER` actor resolver

```mermaid
erDiagram
    AiChatMessages {
        uuid Id PK
        uuid UserId FK
        uuid SessionId FK
        varchar Question
        varchar Answer
        varchar ModelUsed
        int4 PromptTokens
        int4 CompletionTokens
        float8 ResponseTimeMs
        uuid AiChatSessionId FK
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    AiChatSessions {
        uuid Id PK
        uuid UserId FK
        text Title
        timestamptz StartedAtUtc
        timestamptz EndedAtUtc
        bool IsActive
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    Assets {
        uuid Id PK
        varchar AssetTag
        varchar Name
        varchar Category
        varchar SerialNumber
        varchar Status
        uuid LaboratoryId FK
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    AuditLogs {
        uuid Id PK
        uuid UserId FK
        varchar Action
        varchar EntityName
        varchar EntityId
        text OldValues
        text NewValues
        varchar IpAddress
        timestamptz TimestampUtc
        varchar UserName
        varchar UserAgent
        varchar CorrelationId
        bool IsDeleted
        timestamptz DeletedAt
    }
    AuthSessions {
        uuid Id PK
        uuid UserId FK
        varchar RefreshToken
        varchar IpAddress
        varchar UserAgent
        timestamptz CreatedAtUtc
        timestamptz ExpiresAtUtc
        timestamptz RevokedAtUtc
        varchar RevokedByIp
        varchar ReplacedByToken
        bool IsDeleted
        timestamptz DeletedAt
    }
    Campuses {
        uuid Id PK
        varchar Code
        varchar Name
        text Address
        bool IsActive
        timestamptz CreatedAtUtc
        timestamptz LastModifiedAtUtc
        bool IsDeleted
        timestamptz DeletedAt
    }
    ChainOfCustodyEvents {
        uuid Id PK
        uuid AssetId FK
        uuid ReleasedByUserId FK
        uuid ReceivedByUserId FK
        text TransferType
        text Reason
        timestamptz TransferredAtUtc
        text Notes
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    Communications {
        uuid Id PK
        uuid SenderId FK
        uuid RecipientId FK
        varchar Subject
        text Body
        varchar Channel
        varchar Status
        varchar RelatedEntityName
        varchar RelatedEntityId
        timestamptz SentAt
        timestamptz ReadAt
        timestamptz CreatedAt
        bool IsDeleted
        timestamptz DeletedAt
    }
    DamageAttributions {
        uuid Id PK
        uuid AssetId FK
        uuid ReportedByUserId FK
        uuid ResponsibleUserId FK
        text DamageDescription
        varchar Severity
        numeric EstimatedRepairCost
        timestamptz IncidentDateUtc
        varchar Status
        bool IsDeleted
        timestamptz DeletedAt
        timestamptz CreatedAtUtc
        timestamptz LastModifiedAtUtc
    }
    FinancialExpenses {
        uuid Id PK
        varchar Category
        numeric Amount
        varchar Currency
        varchar Description
        timestamptz ExpenseDateUtc
        uuid RecordedByUserId FK
        uuid LaboratoryId FK
        uuid AssetId FK
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    IdempotencyKey {
        uuid Id PK
        text Key
        text RequestName
        text ResponsePayload
        int4 StatusCode
        timestamptz CreatedAtUtc
        timestamptz ExpiresAtUtc
        bool IsDeleted
        timestamptz DeletedAt
        uuid UserId FK
    }
    IdempotencyRecords {
        varchar Key PK
        text ResponseJson
        timestamptz CreatedAt
        bool IsDeleted
        timestamptz DeletedAt
        uuid UserId FK
    }
    InstructorCommunications {
        uuid Id PK
        uuid InstructorUserId FK
        uuid LaboratoryId FK
        text Subject
        text Message
        text Priority
        timestamptz SentAtUtc
        bool IsRead
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    Laboratories {
        uuid Id PK
        varchar Name
        varchar Building
        varchar RoomNumber
        int4 Capacity
        bool IsActive
        text Description
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
        uuid CampusId FK
    }
    MaintenanceRecords {
        uuid Id PK
        uuid AssetId FK
        uuid PerformedByUserId FK
        varchar MaintenanceType
        varchar Description
        timestamptz PerformedAtUtc
        timestamptz NextScheduledUtc
        numeric Cost
        text Status
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        text WorkstationCodes
        text Category
        text Title
        bool IsDeleted
        timestamptz DeletedAt
    }
    MaintenanceSchedules {
        uuid Id PK
        uuid AssetId FK
        varchar Title
        varchar Description
        varchar Frequency
        timestamptz ScheduledDateUtc
        timestamptz CompletedAtUtc
        text Status
        uuid AssignedToUserId FK
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        uuid UserId FK
        bool IsDeleted
        timestamptz DeletedAt
    }
    NetworkDevices {
        uuid Id PK
        uuid AssetId FK
        text IpAddress
        text MacAddress
        text DeviceType
        text FirmwareVersion
        text Status
        timestamptz LastPingUtc
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    NetworkIncidents {
        uuid Id PK
        uuid NetworkDeviceId FK
        uuid ReportedByUserId FK
        varchar Title
        varchar Description
        varchar Severity
        varchar Status
        timestamptz IncidentDateUtc
        timestamptz ResolvedAtUtc
        varchar ResolutionNotes
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    Notifications {
        uuid Id PK
        uuid UserId FK
        varchar Title
        varchar Message
        varchar Type
        bool IsRead
        timestamptz CreatedAtUtc
        timestamptz ReadAtUtc
        bool IsDeleted
        timestamptz DeletedAt
    }
    PcUsageLogs {
        uuid Id PK
        uuid WorkstationId FK
        uuid UserId FK
        timestamptz SessionStartUtc
        timestamptz SessionEndUtc
        float8 DurationMinutes
        text Status
        bool IsDeleted
        timestamptz DeletedAt
    }
    ProblemReports {
        uuid Id PK
        uuid ReportedByUserId FK
        uuid AssetId FK
        uuid WorkstationId FK
        uuid LaboratoryId FK
        varchar Title
        varchar Description
        varchar Category
        varchar Priority
        varchar Status
        timestamptz ReportedAtUtc
        timestamptz ResolvedAtUtc
        text ResolutionNotes
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        uuid UserId FK
        bool IsDeleted
        timestamptz DeletedAt
    }
    QrCodes {
        uuid Id PK
        uuid EntityId
        text EntityType
        text CodeValue
        text ImageUrl
        timestamptz GeneratedAtUtc
        timestamptz ExpiresAtUtc
        bool IsActive
        bool IsDeleted
        timestamptz DeletedAt
        uuid WorkstationId FK
        uuid LaboratoryId FK
    }
    QrSession {
        uuid Id PK
        text Token
        uuid UserId FK
        uuid ResourceId
        text SessionType
        text Status
        timestamptz IssuedAtUtc
        timestamptz ExpiresAtUtc
        timestamptz ConsumedAtUtc
        text ConsumedByIp
        text Notes
        timestamptz CreatedAtUtc
        timestamptz UpdatedAtUtc
        bool IsDeleted
        timestamptz DeletedAt
    }
    RefreshTokens {
        uuid Id PK
        uuid UserId FK
        text Token
        timestamptz ExpiresAtUtc
        timestamptz CreatedAtUtc
        timestamptz RevokedAtUtc
        text ReplacedByToken
        text RevokedReason
        text CreatedByIp
        text RevokedByIp
        timestamptz ExpiresAt
        timestamptz CreatedAt
        timestamptz RevokedAt
        text ReasonRevoked
        bool IsDeleted
        timestamptz DeletedAt
    }
    RepairTickets {
        uuid Id PK
        uuid AssetId FK
        uuid ReportedByUserId FK
        uuid AssignedToUserId FK
        varchar Title
        varchar Description
        varchar Priority
        varchar Status
        timestamptz ReportedAtUtc
        timestamptz StartedAtUtc
        timestamptz ResolvedAtUtc
        numeric Cost
        varchar ResolutionNotes
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    ReplacementRecords {
        uuid Id PK
        uuid LaboratoryId FK
        uuid WorkstationId FK
        uuid OriginalAssetId FK
        uuid ReplacementAssetId FK
        text ItemName
        text Category
        int4 Quantity
        text Urgency
        text Status
        text Justification
        numeric EstimatedCost
        numeric ApprovedCost
        text PreferredVendor
        text DecisionNotes
        uuid ReviewedByUserId FK
        timestamptz ReviewedAtUtc
        uuid RequestedByUserId FK
        timestamptz RequestedAtUtc
        timestamptz FulfilledAtUtc
        uuid AssetId FK
        uuid RepairTicketId FK
        bool IsDeleted
        timestamptz DeletedAt
    }
    ReplacementRequests {
        uuid Id PK
        uuid AssetId FK
        uuid RequestedByUserId FK
        uuid ApprovedByUserId FK
        uuid RepairTicketId FK
        varchar Reason
        text Priority
        varchar Status
        numeric EstimatedCost
        timestamptz RequestedAtUtc
        timestamptz ReviewedAtUtc
        varchar ReviewNotes
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    Reservations {
        uuid Id PK
        uuid UserId FK
        uuid LaboratoryId FK
        uuid WorkstationId FK
        text Title
        varchar Purpose
        timestamptz StartTimeUtc
        timestamptz EndTimeUtc
        varchar Status
        text CancellationReason
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        bool IsDeleted
        timestamptz DeletedAt
    }
    Users {
        uuid Id PK
        varchar FirstName
        varchar LastName
        varchar Email
        varchar PasswordHash
        varchar Role
        bool IsActive
        timestamptz LastLoginUtc
        timestamptz CreatedAtUtc
        text CreatedBy
        timestamptz LastModifiedAtUtc
        text LastModifiedBy
        uuid CampusId FK
        text ProfilePictureUrl
        text PhoneNumber
        text Department
        varchar Pin
        bool IsDeleted
        timestamptz DeletedAt
    }
    Workstation {
        uuid Id PK
        uuid LaboratoryId FK
        text Name
        text Code
        text Hostname
        text IpAddress
        text MacAddress
        text OperatingSystem
        text CpuModel
        text RamSize
        text StorageSize
        text Status
        bool IsActive
        timestamptz LastSeenAtUtc
        text Notes
        timestamptz CreatedAtUtc
        timestamptz UpdatedAtUtc
        bool IsDeleted
        timestamptz DeletedAt
    }
    WorkstationSessions {
        uuid Id PK
        uuid WorkstationId FK
        uuid UserId FK
        timestamptz LoginAtUtc
        timestamptz LogoutAtUtc
        int4 DurationMinutes
        text IpAddress
        text ComputerName
        text Status
        text Notes
        bool IsActive
        timestamptz CreatedAtUtc
        timestamptz UpdatedAtUtc
        bool IsDeleted
        timestamptz DeletedAt
    }
    AiChatSessions ||--o{ AiChatMessages : "AiChatSessionId"
    AiChatSessions ||--o{ AiChatMessages : "SessionId"
    Users ||--o{ AiChatMessages : "UserId"
    Users ||--o{ AiChatSessions : "UserId"
    Laboratories ||--o{ Assets : "LaboratoryId"
    Users ||--o{ AuditLogs : "UserId"
    Users ||--o{ AuthSessions : "UserId"
    Assets ||--o{ ChainOfCustodyEvents : "AssetId"
    Users ||--o{ ChainOfCustodyEvents : "ReceivedByUserId"
    Users ||--o{ ChainOfCustodyEvents : "ReleasedByUserId"
    Users ||--o{ Communications : "RecipientId"
    Users ||--o{ Communications : "SenderId"
    Assets ||--o{ DamageAttributions : "AssetId"
    Users ||--o{ DamageAttributions : "ReportedByUserId"
    Users ||--o{ DamageAttributions : "ResponsibleUserId"
    Assets ||--o{ FinancialExpenses : "AssetId"
    Laboratories ||--o{ FinancialExpenses : "LaboratoryId"
    Users ||--o{ FinancialExpenses : "RecordedByUserId"
    Users ||--o{ IdempotencyKey : "UserId"
    Users ||--o{ IdempotencyRecords : "UserId"
    Users ||--o{ InstructorCommunications : "InstructorUserId"
    Laboratories ||--o{ InstructorCommunications : "LaboratoryId"
    Campuses ||--o{ Laboratories : "CampusId"
    Assets ||--o{ MaintenanceRecords : "AssetId"
    Users ||--o{ MaintenanceRecords : "PerformedByUserId"
    Assets ||--o{ MaintenanceSchedules : "AssetId"
    Users ||--o{ MaintenanceSchedules : "AssignedToUserId"
    Users ||--o{ MaintenanceSchedules : "UserId"
    Assets ||--o{ NetworkDevices : "AssetId"
    NetworkDevices ||--o{ NetworkIncidents : "NetworkDeviceId"
    Users ||--o{ NetworkIncidents : "ReportedByUserId"
    Users ||--o{ Notifications : "UserId"
    Users ||--o{ PcUsageLogs : "UserId"
    Workstation ||--o{ PcUsageLogs : "WorkstationId"
    Assets ||--o{ ProblemReports : "AssetId"
    Laboratories ||--o{ ProblemReports : "LaboratoryId"
    Users ||--o{ ProblemReports : "ReportedByUserId"
    Users ||--o{ ProblemReports : "UserId"
    Workstation ||--o{ ProblemReports : "WorkstationId"
    Laboratories ||--o{ QrCodes : "LaboratoryId"
    Workstation ||--o{ QrCodes : "WorkstationId"
    Users ||--o{ QrSession : "UserId"
    Users ||--o{ RefreshTokens : "UserId"
    Assets ||--o{ RepairTickets : "AssetId"
    Users ||--o{ RepairTickets : "AssignedToUserId"
    Users ||--o{ RepairTickets : "ReportedByUserId"
    Assets ||--o{ ReplacementRecords : "AssetId"
    Laboratories ||--o{ ReplacementRecords : "LaboratoryId"
    Assets ||--o{ ReplacementRecords : "OriginalAssetId"
    RepairTickets ||--o{ ReplacementRecords : "RepairTicketId"
    Assets ||--o{ ReplacementRecords : "ReplacementAssetId"
    Users ||--o{ ReplacementRecords : "RequestedByUserId"
    Users ||--o{ ReplacementRecords : "ReviewedByUserId"
    Workstation ||--o{ ReplacementRecords : "WorkstationId"
    Users ||--o{ ReplacementRequests : "ApprovedByUserId"
    Assets ||--o{ ReplacementRequests : "AssetId"
    RepairTickets ||--o{ ReplacementRequests : "RepairTicketId"
    Users ||--o{ ReplacementRequests : "RequestedByUserId"
    Laboratories ||--o{ Reservations : "LaboratoryId"
    Users ||--o{ Reservations : "UserId"
    Workstation ||--o{ Reservations : "WorkstationId"
    Campuses ||--o{ Users : "CampusId"
    Laboratories ||--o{ Workstation : "LaboratoryId"
    Users ||--o{ WorkstationSessions : "UserId"
    Workstation ||--o{ WorkstationSessions : "WorkstationId"
```
