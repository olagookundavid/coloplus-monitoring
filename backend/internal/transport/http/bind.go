package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	apperrors "coloplus-backend/internal/errors"

	"github.com/gin-gonic/gin"
)

const maxBodyBytes = 1 << 20

func badRequest(msg string) error {
	return fmt.Errorf("%w: %s", apperrors.ErrInvalidInput, msg)
}

const unreadableBody = "the request body could not be read; check the fields and try again"

// bindJSON reads a required JSON body.
func bindJSON(c *gin.Context, dst any) error {
	return decodeBody(c, dst, false)
}

// bindOptionalJSON reads a JSON body that may be empty.
func bindOptionalJSON(c *gin.Context, dst any) error {
	return decodeBody(c, dst, true)
}

// decodeBody is the one door every request body goes through. It accepts only
// what the endpoint declares: a field the endpoint does not know is refused
// rather than ignored, text must be valid UTF-8, and control characters (a NUL
// byte, escape codes) are refused in every string, keys included. Tabs and line
// breaks stay, because notes and reasons are free text. Anything else is not a
// request this API understands, so it never reaches a service.
func decodeBody(c *gin.Context, dst any, optional bool) error {
	raw, err := io.ReadAll(c.Request.Body)
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return badRequest("the request is too large")
		}
		return badRequest(unreadableBody)
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		if optional {
			return nil
		}
		return badRequest(unreadableBody)
	}
	if !utf8.Valid(raw) {
		return badRequest("the request contains characters that cannot be read")
	}
	if err := rejectControlCharacters(raw); err != nil {
		return err
	}

	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		if name, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
			return badRequest("the field " + name + " is not accepted here; remove it and try again")
		}
		return badRequest(unreadableBody)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return badRequest(unreadableBody)
	}
	return nil
}

// rejectControlCharacters walks every string in the body once decoded (so a
// \u0000 escape is caught as well as a raw byte).
func rejectControlCharacters(raw []byte) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return badRequest(unreadableBody)
		}
		text, ok := tok.(string)
		if !ok {
			continue
		}
		for _, r := range text {
			if (r < 0x20 && r != '\t' && r != '\n' && r != '\r') || (r >= 0x7f && r <= 0x9f) {
				return badRequest("the request contains characters that are not allowed")
			}
		}
	}
}

// jsonWrites refuses state-changing requests that are not JSON. A browser
// cannot send application/json cross-site without a CORS preflight, so this
// doubles as a CSRF guard for cookie-authenticated calls.
func jsonWrites() gin.HandlerFunc {
	return func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
			if !strings.HasPrefix(c.GetHeader("Content-Type"), "application/json") {
				abortWith(c, badRequest("send requests with the header Content-Type: application/json"))
				return
			}
		}
		c.Next()
	}
}

// limitBody caps request bodies so a client cannot stream unbounded data.
func limitBody() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBodyBytes)
		c.Next()
	}
}
