// Command printcommit prints the linked commit; buildinfo tests build it.
package main

import (
	"fmt"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/buildinfo"
)

func main() {
	fmt.Println(buildinfo.CommitOrUnknown())
}
