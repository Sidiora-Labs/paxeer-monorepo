module github.com/Sidiora-Technologies/KindleLaunch/core/explorer-link

go 1.27.0

require (
	github.com/Sidiora-Technologies/KindleLaunch/media/metadata v0.0.0-00010101000000-000000000000
	github.com/Sidiora-Technologies/KindleLaunch/shared v0.0.0
	github.com/jackc/pgx/v5 v5.11.0
)

require (
	github.com/jackc/pgpassfile v1.0.0 // indirect
	github.com/jackc/pgservicefile v0.0.0-20240606120523-5a60cdf6a761 // indirect
	github.com/jackc/puddle/v2 v2.2.2 // indirect
	golang.org/x/sync v0.20.0 // indirect
	golang.org/x/text v0.37.0 // indirect
)

replace github.com/Sidiora-Technologies/KindleLaunch/shared => ../../../sdk/launchpad/shared

replace github.com/Sidiora-Technologies/KindleLaunch/media/metadata => ../metadata
